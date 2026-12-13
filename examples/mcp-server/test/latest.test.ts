import { expect, it } from "vitest";
import { latestOnly } from "../page/latest.ts";

it("latestOnly applies only the newest request's answer, whatever order the answers arrive in", async () => {
  const resolvers: ((v: string) => void)[] = [];
  const applied: string[] = [];

  const load = latestOnly(
    () => new Promise<string>((r) => resolvers.push(r)),
    (v) => applied.push(v),
  );

  const first = load();
  const second = load();
  resolvers[1]!("new");
  await second;
  resolvers[0]!("stale");
  await first;
  expect(applied).toEqual(["new"]);
  const third = load();
  resolvers[2]!("newer");
  await third;
  expect(applied).toEqual(["new", "newer"]);
});
