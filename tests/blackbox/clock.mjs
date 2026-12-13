// Loaded into CLI runs by the harness (node --import): shifts the process's clock forward by
// WORKSTAMP_TEST_CLOCK milliseconds, like faketime, so the CLI agrees with the fake server's clock.
const offset = Number(process.env.WORKSTAMP_TEST_CLOCK || 0);
if (offset) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); }
    static now() { return RealDate.now() + offset; }
  };
}
