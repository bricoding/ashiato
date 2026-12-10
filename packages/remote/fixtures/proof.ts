// The test `verify`'s secret. Only the fixture server and the Playwright test import it, never the
// page: page script (and so an agent driving the page) can't make a proof the server accepts.
export const TEST_PROOF = "fixture-person-proof";
