import { expect, it } from "vitest";
import { textFromOcr } from "./ocr-text";

it("keeps single line breaks and removes extra blank lines in transcribed text", () => {
  const text = "解：\n由题可知$x=1$,\n所以$x+1=2$.\n\n(2) 继续推导。\n$$\nx+y=3\n$$\n故结论成立。";
  const reply = { output: { choices: [{ message: { content: [{ text }] } }] } };
  expect(textFromOcr(reply, 1000, 200).text).toBe(text.replace("\n\n", "\n"));
});
