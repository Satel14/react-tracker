import React, { Suspense, lazy } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { message } from "antd";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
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
  vi.spyOn(message, "error").mockImplementation(() => {});
});

afterEach(() => {
  // The page keeps an unsent text on purpose; a sent one is the way to empty it.
  for (const field of document.querySelectorAll("input, textarea")) fireEvent.change(field, { target: { value: "" } });
  vi.restoreAllMocks();
  setTranslations({});
  window.history.replaceState({}, "", "/");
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
  expect(field(words.description)).toHaveFocus();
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

  // Of the reports of a day (429) or of the site's traffic (503).
  test.each([429, 503])("a daily limit is not called an hourly one: %s", async (status) => {
    post.mockRejectedValue(Object.assign(refused(status), { payload: { status, code: "daily_limit" } }));
    render(<BugReportPage />);
    fill(report);
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent(words.failures.dailyLimit);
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

  test.each([503, 422])("can be sent once more, and then nothing is said against it: %s", async (status) => {
    post.mockRejectedValueOnce(refused(status)).mockResolvedValue({ status: 200 });
    render(<BugReportPage />);
    fill(report);
    await send();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await send();
    expect(post).toHaveBeenCalledTimes(2);
    expect(message.success).toHaveBeenCalledWith(words.sent);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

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

// An answer may take most of a minute, and nobody looks at the form that long.
// While the code of the next page is loading, React keeps this one: on screen or
// hidden, as the router is set.
describe.each([
  ["pages change in a transition", undefined],
  ["pages change at once", false],
])("an answer that comes when the visitor has gone elsewhere, %s", (_name, useTransitions) => {
  const report = { name: "Neo", email: "me@gmail.com", description: "The replay does not open" };
  const NeverLoaded = lazy(() => new Promise(() => {}));

  let settle;
  const sendReport = async () => {
    post.mockReturnValue(new Promise((resolve, reject) => { settle = { resolve, reject }; }));
    window.history.replaceState({}, "", "/bugreport");
    render(
      <BrowserRouter useTransitions={useTransitions}>
        <Link to="/help">to help</Link>
        <Link to="/slow">to a page whose code is slow</Link>
        <Link to="/bugreport">to the form</Link>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/bugreport" element={<BugReportPage />} />
            <Route path="/slow" element={<NeverLoaded />} />
            <Route path="*" element={null} />
          </Routes>
        </Suspense>
      </BrowserRouter>,
    );
    fill(report);
    await send();
  };
  const go = (link) => act(async () => { fireEvent.click(screen.getByText(link)); });
  const answer = (how, value) => act(async () => { settle[how](value); });
  const values = () => ["name", "email", "description"].map((name) => field(words[name]).value);

  test.each([
    ["a failed send", refused(502), () => expect(screen.getByRole("alert")).toHaveTextContent(words.failures.failed)],
    ["too many reports", refused(429), () => expect(screen.getByRole("alert")).toHaveTextContent(words.failures.tooMany)],
    ["a refused e-mail", refused(422), () => expect(field(words.email)).toHaveAccessibleDescription(words.problems.email)],
  ])("%s is told on the other page, and the form knows why", async (_case, error, expectReason) => {
    await sendReport();
    await go("to help");
    await answer("reject", error);
    expect(message.error).toHaveBeenCalledTimes(1);
    expect(message.error.mock.calls[0][0]).toBe(words.notSent);

    await go("to the form");
    expect(values()).toEqual([report.name, report.email, report.description]);
    expectReason();
  });

  test("a failed send is told also while the next page is still loading, and is in the form after Back", async () => {
    await sendReport();
    await go("to a page whose code is slow");
    await answer("reject", refused(502));
    expect(message.error).toHaveBeenCalledTimes(1);

    await act(() => new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
      window.history.back();
    }));
    expect(screen.getByRole("alert")).toHaveTextContent(words.failures.failed);
    expect(screen.getByRole("button", { name: new RegExp(words.send) })).toBeInTheDocument();
  });

  test("the form opened again meanwhile cannot send the same report twice, and is empty once it is sent", async () => {
    await sendReport();
    await go("to help");
    await go("to the form");
    fireEvent.click(document.querySelector(".bugreport__submit"));
    expect(post).toHaveBeenCalledTimes(1);

    await answer("resolve", { status: 200 });
    expect(message.success).toHaveBeenCalledWith(words.sent);
    expect(values()).toEqual(["", "", ""]);
    expect(screen.getByRole("button", { name: new RegExp(words.send) })).toBeInTheDocument();
  });

  test("the form opened again meanwhile names the failure itself", async () => {
    await sendReport();
    await go("to help");
    await go("to the form");
    await answer("reject", refused(502));
    expect(screen.getByRole("alert")).toHaveTextContent(words.failures.failed);
    expect(message.error).not.toHaveBeenCalled();
    fill({ description: `${report.description}!` });
    expect(values()).toEqual([report.name, report.email, `${report.description}!`]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

test("the page speaks Ukrainian", () => {
  setLanguage("ua");
  render(<BugReportPage />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(ua.pages.bugReport.title);
  expect(screen.getByLabelText(new RegExp(`^${ua.pages.bugReport.description}`))).toBeInTheDocument();
  expect(screen.getByRole("button", { name: new RegExp(ua.pages.bugReport.send) })).toBeInTheDocument();
});
