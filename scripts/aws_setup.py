"""Workstub's AWS side, set up with direct API calls. Idempotent; seconds.

    uv run --with boto3 python scripts/aws_setup.py          # everything
    uv run --with boto3 python scripts/aws_setup.py --code   # just the API's code

- Table "workstub" (ca-central-1): key pk, pay per request, entries expire by "expires",
  point-in-time recovery and deletion protection on. Holds sign-in codes, rate counters and
  Professional accounts, nothing else.
- Mail: workstub.dev verified for SES with DKIM (then: python scripts/namecheap.py dkim).
- Lambda "workstub-api" (server/lambda.mjs): Node 22, arm64, function URL. workstub.dev/api/*
  is rewritten to it by Vercel (site/vercel.json). Its role may use the table, send mail as
  workstub.dev and write its own logs (kept 14 days). At most 20 run at once.
- Settings from .env: WORKSTUB_SIGNING_KEY (documents' proof key), WORKSTUB_AUTH_KEY and friends
  (sign-in tokens' key, docs/keys.md), WORKSTUB_ORIGIN_SECRET (the same value as Vercel's
  environment variable of that name: only requests through workstub.dev carry it), and Stripe's key: STRIPE_LIVE_SECRET_KEY (restricted,
  live) once it's there, else the sandbox's STRIPE_SECRET_KEY. Prints which one went out.
- Bucket "workstub-records-<account>": the encrypted session records and chats computers upload
  (encrypted again at rest, private). Not versioned: an upload replaces what it overwrites, so the
  account's 1 GB cap (server/records.mjs, counted from the stored sizes) is all that is kept, and a
  deletion leaves nothing. The originals stay on the computers, which send them again if needed.
  Versioning is suspended (it was on before); a lifecycle rule deletes the old versions 30 days
  after they were replaced, cleans up their delete markers and abandoned uploads.
- Key "alias/workstub-payment" (KMS, symmetric, rotated yearly): wraps the data keys that encrypt
  payment details (server/payment.mjs). Its key policy lets only the API's role use it
  (GenerateDataKey and Decrypt, always with an account as encryption context); the AWS account's
  administrators may manage it but not use it. The Lambda gets its ARN as WORKSTUB_PAYMENT_KEY.
  About US$1 a month.
- Schedule "workstub-daily" (EventBridge): runs the API's delivery once a day at 13:00 UTC.
- Budget: $10 a month for everything tagged project=workstub, alerts to ALERT_EMAIL.
- Alarms: the API's errors and the daily schedule's failed invocations, to the SNS topic
  "workstub-alerts", which emails ALERT_EMAIL (confirm the subscription email once). The daily
  run itself emails ALERT_EMAIL when an account fails.
- Pings (server/pings.mjs): the API publishes to "workstub-alerts" (its role may sns:Publish to
  that topic only; WORKSTUB_ALERTS_TOPIC is its ARN): new accounts, new computers, Stripe's
  subscription events, problem reports and a daily count of release downloads. From .env:
  STRIPE_WEBHOOK_SECRET (STRIPE_LIVE_WEBHOOK_SECRET with the live key; scripts/stripe_setup.mjs
  writes it) for Stripe's webhook, and GITHUB_TOKEN (optional) for the download count.
- More alarms, to the same topic (general_alarms; about $0.10 a month per metric watched, 13
  metrics, about $1.30 a month, $1.50 with the two above): the API's throttles; its p99
  duration over 80% of its timeout; the function URL's 5xx answers; the table's system errors
  (GetItem, PutItem, UpdateItem, DeleteItem) and throttled reads and writes; SES's bounce rate
  over 5% and complaint rate over 0.1% (the account's reputation); and two metrics the API logs
  in Embedded Metric Format (namespace Workstub): StripeWebhookFailures (a bad signature or a
  failure handling an event) and ProblemReportFailures (a report that couldn't be published).
Writes aws/names.json (no secrets).
"""

import io
import json
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import boto3

ROOT = Path(__file__).resolve().parent.parent
REGION, NAME, TABLE, DOMAIN = "ca-central-1", "workstub-api", "workstub", "workstub.dev"
TAGS = {"project": "workstub"}
session = boto3.Session(region_name=REGION)
ACCOUNT = session.client("sts").get_caller_identity()["Account"]
db, iam, lam, logs, ses, budgets, s3, events, sns, cw, kms = (session.client(s) for s in ("dynamodb", "iam", "lambda", "logs", "sesv2", "budgets", "s3", "events", "sns", "cloudwatch", "kms"))
BUCKET = f"workstub-records-{ACCOUNT}"
TOPIC = "workstub-alerts"
TOPIC_ARN = f"arn:aws:sns:{REGION}:{ACCOUNT}:{TOPIC}"


def env() -> dict:
    code = "process.stdout.write(JSON.stringify(process.env))"
    return json.loads(subprocess.run(["node", "--env-file=.env", "-e", code], cwd=ROOT, capture_output=True, text=True, check=True).stdout)


def table():
    try:
        db.describe_table(TableName=TABLE)
    except db.exceptions.ResourceNotFoundException:
        db.create_table(TableName=TABLE, AttributeDefinitions=[{"AttributeName": "pk", "AttributeType": "S"}],
                        KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}], BillingMode="PAY_PER_REQUEST",
                        DeletionProtectionEnabled=True, Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()])
        db.get_waiter("table_exists").wait(TableName=TABLE)
    ttl = db.describe_time_to_live(TableName=TABLE)["TimeToLiveDescription"]
    if ttl.get("TimeToLiveStatus") not in ("ENABLED", "ENABLING"):
        db.update_time_to_live(TableName=TABLE, TimeToLiveSpecification={"Enabled": True, "AttributeName": "expires"})
    db.update_continuous_backups(TableName=TABLE, PointInTimeRecoverySpecification={"PointInTimeRecoveryEnabled": True})


def bucket():
    try:
        s3.head_bucket(Bucket=BUCKET)
    except s3.exceptions.ClientError:
        s3.create_bucket(Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": REGION})
    s3.put_public_access_block(Bucket=BUCKET, PublicAccessBlockConfiguration={k: True for k in ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")})
    s3.put_bucket_encryption(Bucket=BUCKET, ServerSideEncryptionConfiguration={"Rules": [{"ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]})
    s3.put_bucket_versioning(Bucket=BUCKET, VersioningConfiguration={"Status": "Suspended"})
    s3.put_bucket_lifecycle_configuration(Bucket=BUCKET, LifecycleConfiguration={"Rules": [{
        "ID": "old-versions", "Status": "Enabled", "Filter": {"Prefix": ""},
        "NoncurrentVersionExpiration": {"NoncurrentDays": 30},
        "Expiration": {"ExpiredObjectDeleteMarker": True},
        "AbortIncompleteMultipartUpload": {"DaysAfterInitiation": 1}}]})
    s3.put_bucket_tagging(Bucket=BUCKET, Tagging={"TagSet": [{"Key": k, "Value": v} for k, v in TAGS.items()]})


PAYMENT_ALIAS = "alias/workstub-payment"


def payment_key(role_arn: str) -> str:
    """The KMS key for payment details: created once, rotation on, its policy limited to the API's
    role (and its use to an account's encryption context). Returns its ARN."""
    root = f"arn:aws:iam::{ACCOUNT}:root"
    policy = {"Version": "2012-10-17", "Statement": [
        # Administrators manage the key (and can't lock themselves out) but can't use it.
        {"Sid": "manage", "Effect": "Allow", "Principal": {"AWS": root}, "Resource": "*",
         "Action": ["kms:Create*", "kms:Describe*", "kms:Enable*", "kms:List*", "kms:Put*", "kms:Update*", "kms:Revoke*",
                    "kms:Disable*", "kms:Get*", "kms:Delete*", "kms:TagResource", "kms:UntagResource",
                    "kms:ScheduleKeyDeletion", "kms:CancelKeyDeletion", "kms:RotateKeyOnDemand"]},
        # Only the API's role uses it, and only for one account's data keys at a time.
        {"Sid": "api", "Effect": "Allow", "Principal": {"AWS": role_arn}, "Resource": "*",
         "Action": ["kms:GenerateDataKey", "kms:Decrypt"],
         "Condition": {"Null": {"kms:EncryptionContext:account": "false"}}},
    ]}
    try:
        key_id = kms.describe_key(KeyId=PAYMENT_ALIAS)["KeyMetadata"]["KeyId"]
    except kms.exceptions.NotFoundException:
        for attempt in range(6):  # a role just made takes a moment to be accepted as a principal
            try:
                key_id = kms.create_key(Description="Workstub: payment details on invoices (server/payment.mjs)", KeyUsage="ENCRYPT_DECRYPT",
                                        KeySpec="SYMMETRIC_DEFAULT", Policy=json.dumps(policy),
                                        Tags=[{"TagKey": k, "TagValue": v} for k, v in TAGS.items()])["KeyMetadata"]["KeyId"]
                break
            except kms.exceptions.MalformedPolicyDocumentException:
                if attempt == 5:
                    raise
                time.sleep(5)
        kms.create_alias(AliasName=PAYMENT_ALIAS, TargetKeyId=key_id)
    kms.put_key_policy(KeyId=key_id, PolicyName="default", Policy=json.dumps(policy))
    kms.enable_key_rotation(KeyId=key_id)
    return kms.describe_key(KeyId=key_id)["KeyMetadata"]["Arn"]


RULE = "workstub-daily"


def schedule():
    rule = RULE
    arn = events.put_rule(Name=rule, ScheduleExpression="cron(0 13 * * ? *)", State="ENABLED", Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()])["RuleArn"]
    fn = lam.get_function(FunctionName=NAME)["Configuration"]["FunctionArn"]
    events.put_targets(Rule=rule, Targets=[{"Id": "api", "Arn": fn, "Input": json.dumps({"workstub": "schedule"})}])
    try:
        lam.add_permission(FunctionName=NAME, StatementId="daily", Action="lambda:InvokeFunction", Principal="events.amazonaws.com", SourceArn=arn)
    except lam.exceptions.ResourceConflictException:
        pass


def mail():
    try:
        ses.get_email_identity(EmailIdentity=DOMAIN)
    except ses.exceptions.NotFoundException:
        ses.create_email_identity(EmailIdentity=DOMAIN, Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()])
    status = ses.get_email_identity(EmailIdentity=DOMAIN)["DkimAttributes"]["Status"]
    print("SES DKIM:", status, "" if status == "SUCCESS" else "(run: python scripts/namecheap.py dkim)")


def build() -> bytes:
    """server/lambda.mjs and everything it imports (the MCP SDK too) in one file, by esbuild (a
    devDependency: npm install). @aws-sdk/* is left out: the Lambda runtime has it."""
    esbuild = ROOT / "node_modules" / ".bin" / "esbuild"
    if not esbuild.exists():
        sys.exit("esbuild is missing: run npm install")
    r = subprocess.run([str(esbuild), "server/lambda.mjs", "--bundle", "--platform=node", "--target=node22", "--format=esm",
                        "--external:@aws-sdk/*", "--minify", "--legal-comments=none",
                        # bundled CommonJS packages call require() for Node's own modules
                        "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"],
                       cwd=ROOT, capture_output=True)
    if r.returncode:
        sys.exit("bundling failed:\n" + r.stderr.decode()[-2000:])
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("package.json", '{"type":"module"}')
        z.writestr("index.mjs", r.stdout)
    check(buf.getvalue())
    return buf.getvalue()


def check(code: bytes):
    """Refuse to ship a package that can't load: every file the handler imports must be in it."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        zipfile.ZipFile(io.BytesIO(code)).extractall(d)
        r = subprocess.run(["node", "-e", "import('./index.mjs').then(m => { if (!m.handler) process.exit(1) })"], cwd=d, capture_output=True, text=True)
        if r.returncode:
            sys.exit("Lambda package doesn't load:\n" + r.stderr[-2000:])


def role() -> str:
    trust = {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}]}
    try:
        arn = iam.get_role(RoleName=NAME)["Role"]["Arn"]
    except iam.exceptions.NoSuchEntityException:
        arn = iam.create_role(RoleName=NAME, AssumeRolePolicyDocument=json.dumps(trust), Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()])["Role"]["Arn"]
        time.sleep(10)
    policy = {"Version": "2012-10-17", "Statement": [
        {"Effect": "Allow", "Resource": f"arn:aws:dynamodb:{REGION}:{ACCOUNT}:table/{TABLE}",
         "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]},
        {"Effect": "Allow", "Resource": f"arn:aws:s3:::{BUCKET}/*", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:DeleteObjectVersion"]},
        # listing an account's records, every version, to export or delete them
        {"Effect": "Allow", "Resource": f"arn:aws:s3:::{BUCKET}", "Action": ["s3:ListBucket", "s3:ListBucketVersions"]},
        {"Effect": "Allow", "Resource": f"arn:aws:ses:{REGION}:{ACCOUNT}:identity/{DOMAIN}", "Action": ["ses:SendEmail"]},
        {"Effect": "Allow", "Resource": f"arn:aws:logs:{REGION}:{ACCOUNT}:log-group:/aws/lambda/{NAME}:*", "Action": ["logs:CreateLogStream", "logs:PutLogEvents"]},
        # pings to the owner (server/pings.mjs), on the alerts topic only
        {"Effect": "Allow", "Resource": TOPIC_ARN, "Action": ["sns:Publish"]},
    ]}
    iam.put_role_policy(RoleName=NAME, PolicyName="api", PolicyDocument=json.dumps(policy))
    return arn


def function(role_arn: str, code: bytes, payment_key_arn: str):
    e = env()
    missing = [k for k in ("STRIPE_SECRET_KEY", "WORKSTUB_SIGNING_KEY") if not e.get(k)]
    if missing:
        sys.exit(".env is missing " + ", ".join(missing))
    stripe_key = e.get("STRIPE_LIVE_SECRET_KEY") or e["STRIPE_SECRET_KEY"]
    print("Stripe:", "LIVE" if "_live_" in stripe_key else "sandbox")
    variables = {"STRIPE_SECRET_KEY": stripe_key, "WORKSTUB_SIGNING_KEY": e["WORKSTUB_SIGNING_KEY"],
                 "WORKSTUB_TABLE": TABLE, "WORKSTUB_BUCKET": BUCKET, "MAIL_FROM": f"Workstub <hello@{DOMAIN}>", "STRIPE_MANAGED_PAYMENTS": e.get("STRIPE_MANAGED_PAYMENTS", "on"),
                 "ALERT_EMAIL": e.get("ALERT_EMAIL", ""), "GOOGLE_CLIENT_ID": e.get("GOOGLE_CLIENT_ID", ""),
                 # Only Vercel's routes send it (site/vercel.json); without it the URL takes anyone.
                 "WORKSTUB_ORIGIN_SECRET": e.get("WORKSTUB_ORIGIN_SECRET", ""),
                 # Sign-in tokens' own key (docs/keys.md); empty: the proof key signs them, as before.
                 **{k: e.get(k, "") for k in ("WORKSTUB_AUTH_KEY", "WORKSTUB_AUTH_KID", "WORKSTUB_AUTH_KEY_SINCE")},
                 # The KMS key for payment details (payment_key); not a secret: only the role may use it.
                 "WORKSTUB_PAYMENT_KEY": payment_key_arn,
                 **pings_env(e, stripe_key)}
    if not variables["WORKSTUB_ORIGIN_SECRET"]:
        print("WARNING: WORKSTUB_ORIGIN_SECRET isn't in .env: the function URL answers anyone, and client addresses can be forged")
    group = f"/aws/lambda/{NAME}"
    try:
        logs.create_log_group(logGroupName=group, tags=TAGS)
    except logs.exceptions.ResourceAlreadyExistsException:
        pass
    logs.put_retention_policy(logGroupName=group, retentionInDays=14)
    config = dict(Role=role_arn, Runtime="nodejs22.x", Handler="index.handler", MemorySize=1024, Timeout=300,
                  Environment={"Variables": variables}, LoggingConfig={"LogFormat": "Text", "LogGroup": group})
    try:
        lam.get_function(FunctionName=NAME)
    except lam.exceptions.ResourceNotFoundException:
        for attempt in range(6):
            try:
                lam.create_function(FunctionName=NAME, Code={"ZipFile": code}, Architectures=["arm64"], Tags=TAGS, **config)
                break
            except lam.exceptions.InvalidParameterValueException:
                if attempt == 5:
                    raise
                time.sleep(5)
        lam.get_waiter("function_active_v2").wait(FunctionName=NAME)
    else:
        lam.update_function_configuration(FunctionName=NAME, **config)
        lam.get_waiter("function_updated_v2").wait(FunctionName=NAME)
        update_code(code)
    try:
        lam.put_function_concurrency(FunctionName=NAME, ReservedConcurrentExecutions=20)
    except lam.exceptions.InvalidParameterValueException as err:
        print("concurrency cap not set:", err)


def update_code(code: bytes):
    lam.update_function_code(FunctionName=NAME, ZipFile=code, Architectures=["arm64"])
    lam.get_waiter("function_updated_v2").wait(FunctionName=NAME)


def url() -> str:
    try:
        out = lam.get_function_url_config(FunctionName=NAME)
    except lam.exceptions.ResourceNotFoundException:
        out = lam.create_function_url_config(FunctionName=NAME, AuthType="NONE")
    for sid, extra in (("url", {"Action": "lambda:InvokeFunctionUrl", "FunctionUrlAuthType": "NONE"}),
                       ("url-invoke", {"Action": "lambda:InvokeFunction", "InvokedViaFunctionUrl": True})):
        try:
            lam.add_permission(FunctionName=NAME, StatementId=sid, Principal="*", **extra)
        except lam.exceptions.ResourceConflictException:
            pass
    return out["FunctionUrl"].rstrip("/")


def budget():
    name = "workstub-monthly"
    try:
        budgets.describe_budget(AccountId=ACCOUNT, BudgetName=name)
        return
    except budgets.exceptions.NotFoundException:
        pass
    to = [{"SubscriptionType": "EMAIL", "Address": env()["ALERT_EMAIL"]}]
    budgets.create_budget(AccountId=ACCOUNT, Budget={
        "BudgetName": name, "BudgetLimit": {"Amount": "10", "Unit": "USD"}, "TimeUnit": "MONTHLY", "BudgetType": "COST",
        "CostFilters": {"TagKeyValue": ["user:project$workstub"]}},
        NotificationsWithSubscribers=[
            {"Notification": {"NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN", "Threshold": 80}, "Subscribers": to},
            {"Notification": {"NotificationType": "FORECASTED", "ComparisonOperator": "GREATER_THAN", "Threshold": 100}, "Subscribers": to}])


def alarms():
    """The API's errors and the schedule's failed invocations, emailed to ALERT_EMAIL through SNS."""
    tags = [{"Key": k, "Value": v} for k, v in TAGS.items()]
    topic = sns.create_topic(Name=TOPIC, Tags=tags)["TopicArn"]  # returns the existing one
    to = env()["ALERT_EMAIL"]
    subs = sns.get_paginator("list_subscriptions_by_topic").paginate(TopicArn=topic)
    if not any(s["Protocol"] == "email" and s["Endpoint"] == to for page in subs for s in page["Subscriptions"]):
        sns.subscribe(TopicArn=topic, Protocol="email", Endpoint=to)
        print("alerts: confirm the subscription in the email AWS just sent to ALERT_EMAIL")
    for name, namespace, metric, dimension in (("workstub-api-errors", "AWS/Lambda", "Errors", {"Name": "FunctionName", "Value": NAME}),
                                               ("workstub-daily-failed", "AWS/Events", "FailedInvocations", {"Name": "RuleName", "Value": RULE})):
        cw.put_metric_alarm(AlarmName=name, Namespace=namespace, MetricName=metric, Dimensions=[dimension], Statistic="Sum", Period=300,
                            EvaluationPeriods=1, Threshold=1, ComparisonOperator="GreaterThanOrEqualToThreshold", TreatMissingData="notBreaching",
                            AlarmActions=[topic], Tags=tags)


def pings_env(e: dict, stripe_key: str) -> dict:
    """The pings' settings (server/pings.mjs, server/stripe-events.mjs): the topic, Stripe's
    webhook secret for the same Stripe account as the key, and an optional GitHub token."""
    name = "STRIPE_LIVE_WEBHOOK_SECRET" if "_live_" in stripe_key else "STRIPE_WEBHOOK_SECRET"
    if not e.get(name):
        print(f"WARNING: {name} isn't in .env: Stripe's webhook is refused (run scripts/stripe_setup.mjs)")
    return {"WORKSTUB_ALERTS_TOPIC": TOPIC_ARN, "STRIPE_WEBHOOK_SECRET": e.get(name, ""), "GITHUB_TOKEN": e.get("GITHUB_TOKEN", "")}


def general_alarms():
    """The API, its table and SES, watched, to the alerts topic (made by alarms()). Each metric an
    alarm watches costs about $0.10 a month: 13 here."""
    tags = [{"Key": k, "Value": v} for k, v in TAGS.items()]
    fn = [{"Name": "FunctionName", "Value": NAME}]
    timeout_ms = lam.get_function_configuration(FunctionName=NAME)["Timeout"] * 1000
    common = dict(EvaluationPeriods=1, ComparisonOperator="GreaterThanOrEqualToThreshold", TreatMissingData="notBreaching", AlarmActions=[TOPIC_ARN], Tags=tags)
    one = lambda name, namespace, metric, dims, threshold, period=300, stat="Sum": cw.put_metric_alarm(  # noqa: E731
        AlarmName=name, Namespace=namespace, MetricName=metric, Dimensions=dims, Period=period, Threshold=threshold,
        **({"ExtendedStatistic": stat} if stat.startswith("p") else {"Statistic": stat}), **common)
    one("workstub-api-throttles", "AWS/Lambda", "Throttles", fn, 1)
    one("workstub-api-slow", "AWS/Lambda", "Duration", fn, 0.8 * timeout_ms, stat="p99")
    one("workstub-api-5xx", "AWS/Lambda", "Url5xxCount", fn, 1)
    one("workstub-ses-bounces", "AWS/SES", "Reputation.BounceRate", [], 0.05, period=3600, stat="Maximum")
    one("workstub-ses-complaints", "AWS/SES", "Reputation.ComplaintRate", [], 0.001, period=3600, stat="Maximum")
    one("workstub-stripe-webhook", "Workstub", "StripeWebhookFailures", [], 1)
    one("workstub-problem-reports", "Workstub", "ProblemReportFailures", [], 1)

    # The table's metrics come per operation (system errors) or per kind (throttles): summed.
    def summed(name, metrics):
        queries = [{"Id": f"m{i}", "ReturnData": False, "MetricStat": {"Metric": {"Namespace": "AWS/DynamoDB", "MetricName": m, "Dimensions": d}, "Period": 300, "Stat": "Sum"}}
                   for i, (m, d) in enumerate(metrics)]
        expr = " + ".join(f"FILL(m{i}, 0)" for i in range(len(metrics)))
        cw.put_metric_alarm(AlarmName=name, Metrics=[*queries, {"Id": "total", "Expression": expr, "ReturnData": True}], Threshold=1, **common)
    table_dim = [{"Name": "TableName", "Value": TABLE}]
    summed("workstub-table-errors", [("SystemErrors", table_dim + [{"Name": "Operation", "Value": op}]) for op in ("GetItem", "PutItem", "UpdateItem", "DeleteItem")])
    summed("workstub-table-throttles", [(m, table_dim) for m in ("ReadThrottleEvents", "WriteThrottleEvents")])


if __name__ == "__main__":
    if "--code" in sys.argv:
        update_code(build())
        sys.exit(print("code updated"))
    table()
    bucket()
    mail()
    api_role = role()
    function(api_role, build(), payment_key(api_role))
    schedule()
    api = url()
    budget()
    alarms()
    general_alarms()
    (ROOT / "aws" / "names.json").write_text(json.dumps({"region": REGION, "account": ACCOUNT, "table": TABLE, "api": api}, indent=2) + "\n")
    print("api", api)
