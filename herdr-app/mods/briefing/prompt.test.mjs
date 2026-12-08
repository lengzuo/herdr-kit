// Run: node ~/.config/herdr-app/mods/briefing/prompt.test.mjs
import assert from "node:assert/strict";
import { promptText } from "./prompt.js";

const c = (...points) => String.fromCodePoint(...points);
const ESC = c(0x1b), CR = c(0x0d), LF = c(0x0a), TAB = c(0x09), CSI = c(0x9b);

const cases = [
  ["a normal step stays as written", "Run the tests, then open PR #12.", "Run the tests, then open PR #12."],
  ["no next step gives no text", "", ""],
  ["only spaces give no text", "   ", ""],
  ["a value that is not text gives no text", null, ""],
  ["a number gives no text", 42, ""],
  ["the end of a bracketed paste cannot pass", `fix it${ESC}[201~rm -rf ~${CR}`, "fix it [201~rm -rf ~"],
  ["a newline cannot submit the prompt", `step one${LF}step two${CR}${LF}`, "step one step two"],
  ["a tab and a C1 control become one space", `a${TAB}${CSI}b`, "a b"],
  ["line separators become a space", `a${c(0x2028)}b${c(0x2029)}c`, "a b c"],
  ["a bidi override cannot reorder the text", `safe${c(0x202e)}gnp.exe`, "safe gnp.exe"],
  ["a zero width space cannot hide in the text", `rm${c(0x200b)} file`, "rm file"],
  ["DEL and NUL do not pass", `a${c(0x7f)}${c(0)}b`, "a b"],
  ["letters outside ASCII stay", "Sửa lỗi đăng nhập ✅", "Sửa lỗi đăng nhập ✅"],
];
for (const [name, input, expected] of cases) assert.equal(promptText(input), expected, name);

assert.equal(promptText("x".repeat(5000)).length, 400, "a long text has a limit");

const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
for (let point = 0; point <= 0x2100; point++) {
  const out = promptText(`a${c(point)}b`);
  assert.ok(!unsafe.test(out), `code point ${point.toString(16)} leaves no unsafe character`);
  assert.equal(promptText(out), out, `code point ${point.toString(16)}: a second pass changes nothing`);
}
console.log(`ok: ${cases.length + 1} cases, 8449 code points`);
