import { expect, test } from "vitest";

import { phoneOf } from "./install";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

test("recognises the phones that can add it to their home screen", () => {
  expect(phoneOf(`${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`, 5)).toBe("ios");
  expect(phoneOf(`${IPHONE} CriOS/150.0.0.0 Mobile/15E148 Safari/604.1`, 5)).toBe("ios");
  expect(phoneOf("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/150.0.0.0 Mobile Safari/537.36", 5)).toBe("android");
});

test("an iPad passes itself off as a Mac", () => {
  expect(phoneOf(MAC, 5)).toBe("ios");
  expect(phoneOf(MAC, 0)).toBeNull();
});

test("says nothing on a computer or inside another app", () => {
  expect(phoneOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0.0.0 Safari/537.36", 10)).toBeNull();
  expect(phoneOf(`${IPHONE} Mobile/15E148 Instagram 400.0`, 5)).toBeNull();
  expect(phoneOf("Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP4A; wv) Chrome/150.0.0.0 Mobile Safari/537.36", 5)).toBeNull();
});
