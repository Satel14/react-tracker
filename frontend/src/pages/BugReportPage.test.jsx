import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { message } from "antd";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import BugReportPage from "./BugReportPage";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const post = vi.fn();

vi.mock("../api/fetch", () => ({ post: (...args) => post(...args) }));

const words = en.pages.bugReport;
const refused = (status) => Object.assign(new Error(`Request failed with status ${status}`), { status });

beforeEach(() => {
  post.mockReset();
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  vi.spyOn(message, "success").mockImplementation(() => {});
});

afterEach(() => {
  // The page keeps an unsent text on purpose; a sent one is the way to empty it.
  for (const field of document.querySelectorAll("input, textarea")) fireEvent.change(field, { target: { value: "" } });
  vi.restoreAllMocks();
  setTranslations({});
});

const field = (name) => screen.getByLabelText(new RegExp(`^${name}`));
const fill = ({ name, email, description }) => {
  if (name !== undefined) fireEvent.change(field(words.name), { target: { value: name } });
  if (email !== undefined) fireEvent.change(field(words.email), { target: { value: email } });
  if (description !== undefined) fireEvent.change(field(words.description), { target: { value: description } });
};
const send = async () => {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: new RegExp(words.send) })); });
};

test.each(["me@gmail", "me gmail.com", "me@", "@gmail.com", "me@gmail.c"])(
  "a mistyped e-mail is named before anything is sent: %s",
  async (email) => {
    render(<BugReportPage />);
    fill({ email, description: "The replay does not open" });
    await send();

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(words.problems.email);
    expect(field(words.email)).toHaveAttribute("aria-invalid", "true");
    expect(field(words.email)).toHaveAccessibleDescription(words.problems.email);
    expect(field(words.email)).toHaveFocus();
    expect(field(words.description)).not.toHaveAttribute("aria-invalid", "true");
    expect(field(words.description)).toHaveValue("The replay does not open");
  },
);

test("the mark goes away as soon as the field is corrected", async () => {
  render(<BugReportPage />);
  fill({ email: "me@gmail", description: "Text" });
  await send();
  fill({ email: "me@gmail.com" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(field(words.email)).not.toHaveAttribute("aria-invalid", "true");
});

test("an empty description is named too", async () => {
  render(<BugReportPage />);
  fill({ description: "   " });
  await send();
  expect(post).not.toHaveBeenCalled();
  expect(field(words.description)).toHaveAccessibleDescription(words.problems.empty);
});

test("a text over the server's limit is not sent and not cut", async () => {
  const long = "a".repeat(5001);
  render(<BugReportPage />);
  fill({ description: long });
  await send();
  expect(post).not.toHaveBeenCalled();
  expect(field(words.description)).toHaveAccessibleDescription(words.problems.tooLong);
  expect(field(words.description)).toHaveValue(long);
});

test("a good report goes out and empties the form", async () => {
  post.mockResolvedValue({ status: 200 });
  render(<BugReportPage />);
  fill({ name: "Neo", email: " me@gmail.com ", description: "The replay does not open" });
  await send();
  expect(post).toHaveBeenCalledWith("/bugreport/send", { name: "Neo", email: "me@gmail.com", description: "The replay does not open" });
  expect(message.success).toHaveBeenCalledWith(words.sent);
  expect(field(words.description)).toHaveValue("");
  expect(field(words.email)).toHaveValue("");
});

test("the e-mail may stay empty", async () => {
  post.mockResolvedValue({ status: 200 });
  render(<BugReportPage />);
  fill({ description: "The replay does not open" });
  await send();
  expect(post).toHaveBeenCalledTimes(1);
});

describe("a report the server did not take", () => {
  const report = { name: "Neo", email: "me@gmail.com", description: "The replay does not open" };

  const expectKept = () => {
    expect(field(words.name)).toHaveValue(report.name);
    expect(field(words.email)).toHaveValue(report.email);
    expect(field(words.description)).toHaveValue(report.description);
  };

  test("422 points at the e-mail", async () => {
    post.mockRejectedValue(refused(422));
    render(<BugReportPage />);
    fill(report);
    await send();
    expect(field(words.email)).toHaveAccessibleDescription(words.problems.email);
    expectKept();
  });

  test("422 without an e-mail does not blame it", async () => {
    post.mockRejectedValue(refused(422));
    render(<BugReportPage />);
    fill({ description: report.description });
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent(words.failures.failed);
    expect(field(words.email)).not.toHaveAttribute("aria-invalid", "true");
  });

  test("429 says to come back later", async () => {
    post.mockRejectedValue(refused(429));
    render(<BugReportPage />);
    fill(report);
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent(words.failures.tooMany);
    expectKept();
  });

  test.each([["503", refused(503)], ["no connection", new TypeError("Failed to fetch")]])(
    "any other failure asks to try again: %s",
    async (_case, error) => {
      post.mockRejectedValue(error);
      render(<BugReportPage />);
      fill(report);
      await send();
      expect(screen.getByRole("alert")).toHaveTextContent(words.failures.failed);
      expectKept();
    },
  );

  test("is still in the form after a look at another page", async () => {
    post.mockRejectedValue(refused(429));
    const { unmount } = render(<BugReportPage />);
    fill(report);
    await send();
    unmount();
    render(<BugReportPage />);
    expectKept();
  });
});

test("what was typed while a report was on its way is not thrown out", async () => {
  let answer;
  post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  render(<BugReportPage />);
  fill({ description: "The replay does not open" });
  await send();
  fill({ description: "The replay does not open. And the map is black." });
  await act(async () => { answer({ status: 200 }); });
  expect(field(words.description)).toHaveValue("The replay does not open. And the map is black.");
});

test("the page speaks Ukrainian", () => {
  setLanguage("ua");
  render(<BugReportPage />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(ua.pages.bugReport.title);
  expect(screen.getByLabelText(new RegExp(`^${ua.pages.bugReport.description}`))).toBeInTheDocument();
  expect(screen.getByRole("button", { name: new RegExp(ua.pages.bugReport.send) })).toBeInTheDocument();
});
