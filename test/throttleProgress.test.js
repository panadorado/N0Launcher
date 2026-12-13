const test = require("node:test");
const assert = require("node:assert");
const { throttleProgress } = require("../src/utils/throttleProgress");

test("gộp tiến trình cùng giai đoạn, không bỏ sự kiện đổi giai đoạn", () => {
  let time = 1000;
  const sent = [];
  const push = throttleProgress((p) => sent.push(`${p.phase}:${p.percent}`), 100, () => time);
  for (let i = 1; i <= 50; i++) {
    push({ phase: "downloading", percent: i });
    time += 10;
  }
  push({ phase: "downloading", percent: 100 });
  push({ phase: "launched", percent: 100 });
  assert.ok(sent.length < 10);
  assert.deepStrictEqual(sent.slice(-2), ["downloading:100", "launched:100"]);
});
