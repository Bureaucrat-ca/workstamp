// Loaded into a CLI run by the harness (node --import): the process dies the moment the server
// has answered a request to WORKSTUB_TEST_CRASH_AFTER, before it can act on the answer, the way
// a computer that loses power then would.
const path = process.env.WORKSTUB_TEST_CRASH_AFTER;
if (path) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    const res = await real(url, ...rest);
    if (new URL(url).pathname === path && res.ok) { await res.arrayBuffer(); process.exit(137); }
    return res;
  };
}
