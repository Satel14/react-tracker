import { act, screen } from "@testing-library/react";
import { ConfigProvider, notification } from "antd";
import openNotification from "./Notification";

// Without a real browser no animation ever ends, and the notice would stay.
beforeAll(() => ConfigProvider.config({ theme: { token: { motion: false } } }));
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  notification.destroy();
  await pass(0);
  vi.useRealTimers();
});

const pass = (seconds) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
const show = async (...args) => {
  const close = openNotification(...args);
  await pass(0);
  await pass(0);
  return close;
};
const titles = () => screen.queryAllByRole("alert").map((notice) => notice.querySelector(".ant-notification-notice-message").textContent);

test("a notice closes by itself after a few seconds, or after the time it is given", async () => {
  await show("info", "Copied", "A link");
  await show("info", "Searched for Neo", "A guess", { duration: 20 });
  expect(titles()).toEqual(["Copied", "Searched for Neo"]);
  await pass(6);
  expect(titles()).toEqual(["Searched for Neo"]);
  await pass(12);
  expect(titles()).toEqual(["Searched for Neo"]);
  await pass(4);
  expect(titles()).toEqual([]);
});

test("a notice can be taken down before its time", async () => {
  const close = await show("info", "Searched for Neo", "A guess", { duration: 20 });
  await show("info", "Copied", "A link");
  close();
  await pass(0);
  expect(titles()).toEqual(["Copied"]);
});
