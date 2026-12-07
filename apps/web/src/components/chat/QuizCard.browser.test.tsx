import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";

vi.mock(import("../../hooks/useSettings"), async (original) => {
  const actual = await original();
  type Settings = ReturnType<typeof actual.getClientSettings>;
  function useClientSettings<T = Settings>(select?: (settings: Settings) => T): T {
    const settings = { ...actual.getClientSettings(), mathRenderingEnabled: true };
    return select ? select(settings) : (settings as T);
  }
  return { ...actual, useClientSettings };
});

import { QuizCardTimelineCard } from "./QuizCard";

const quiz = {
  answer: "A",
  explanation: "Because",
  level: "apply" as const,
  question: "Which?",
  wrongOptions: [
    { option: "B", wrongIdea: "Mistake" },
    { option: "C", wrongIdea: "Another" },
  ],
};

describe("QuizCardTimelineCard", () => {
  it("focuses and sends an open answer, including the skip answer", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{ question: "Explain this." }}
        seed="open-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    const textarea = screen.getByRole("textbox", { name: "Explain your thinking" });
    expect(document.activeElement).toBe(textarea.element());
    await userEvent.type(textarea, "Because it follows.");
    // The virtualized timeline remounts a card scrolled out of view.
    await screen.rerender(
      <QuizCardTimelineCard
        key="remounted"
        quizCard={{ question: "Explain this." }}
        seed="open-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    await expect
      .element(screen.getByRole("textbox", { name: "Explain your thinking" }))
      .toHaveValue("Because it follows.");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSendMessage).toHaveBeenCalledWith("Because it follows.\n\n(card open-1)");

    const skip = vi.fn().mockResolvedValue(undefined);
    await using skipScreen = await render(
      <QuizCardTimelineCard
        quizCard={{ question: "Explain this." }}
        seed="open-2"
        answered={false}
        onSendMessage={skip}
      />,
    );
    await userEvent.click(skipScreen.getByRole("button", { name: "I don't know" }));
    expect(skip).toHaveBeenCalledWith("I don't know.\n\n(card open-2)");
  });

  it("requires thinking after a multiple-choice pick", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={quiz}
        seed="mc-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    const submit = screen.getByRole("button", { name: "Submit" });
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByText("A", { exact: true }));
    expect(submit).toBeDisabled();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Explain your thinking" }),
      "It matches.",
    );
    expect(submit).not.toBeDisabled();
  });

  it("answers and grades a fill-in card", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          question: "For $x$ metres, the unit is ___ and the symbol is ___.",
          blanks: [{ answers: ["meter"] }, { answers: ["m"] }],
        }}
        seed="blanks-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Blank 1" }).element());
    const blankInput = screen.getByRole("textbox", { name: "Blank 1" }).element();
    const questionText = screen.getByText("the unit is", { exact: false }).element();
    expect(
      Math.abs(blankInput.getBoundingClientRect().top - questionText.getBoundingClientRect().top),
    ).toBeLessThan(3);
    await userEvent.type(screen.getByRole("textbox", { name: "Blank 1" }), "meter");
    await userEvent.type(screen.getByRole("textbox", { name: "Blank 2" }), "x");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSendMessage).toHaveBeenCalledWith(
      'Blanks answer: 1. "meter", right; 2. "x", wrong.\n\n(card blanks-1)',
    );
    expect(screen.getByText("Blank 1: Right. Accepted: meter")).toBeVisible();
    expect(screen.getByText("Blank 2: Wrong. Accepted: m")).toBeVisible();
  });

  it("sends a number answer with its unit", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          question: "What is the speed?",
          number: { answer: 9.8, tolerance: 0.1, unit: "m/s" },
        }}
        seed="number-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "9.8");
    expect(send).not.toBeDisabled();
    await userEvent.click(send);
    expect(onSendMessage).toHaveBeenCalledWith(
      'Number answer: "9.8 m/s", right.\n\n(card number-1)',
    );
  });

  it("shows a number card's explanation right after the answer", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          question: "What is the speed?",
          number: { answer: 9.8, tolerance: 0.1 },
          explanation: "Because the force divided by mass gives the speed.",
        }}
        seed="number-explanation-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "9.8");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByText("Because the force divided by mass gives the speed.")).toBeVisible();
  });

  it("shows the answer key and explanation after I don't know on an explained card", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          question: "What is the speed?",
          number: { answer: 9.8, tolerance: 0.1, unit: "m/s" },
          explanation: "Because the force divided by mass gives the speed.",
        }}
        seed="number-explanation-2"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "I don't know" }));
    expect(onSendMessage).toHaveBeenCalledWith(
      "Number answer: I don't know.\n\n(card number-explanation-2)",
    );
    expect(screen.getByText("Expected 9.8 m/s (within 0.1)")).toBeVisible();
    expect(screen.getByText("Because the force divided by mass gives the speed.")).toBeVisible();
  });

  it("shows a blanks card's accepted answers after I don't know", async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          question: "Friction points ___.",
          blanks: [{ answers: ["down the slope", "downhill"] }],
          explanation: "Friction opposes the sliding, which is up the slope.",
        }}
        seed="blanks-explanation-1"
        answered={false}
        onSendMessage={onSendMessage}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "I don't know" }));
    expect(onSendMessage).toHaveBeenCalledWith(
      "Blanks answer: I don't know.\n\n(card blanks-explanation-1)",
    );
    expect(screen.getByText("Blank 1: down the slope / downhill")).toBeVisible();
  });

  it("renders math in card text and keeps the option accessible name", async () => {
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{
          answer: "$x$",
          explanation: "The explanation uses $y$.",
          level: "apply",
          question: "Choose $$x^2$$.",
          wrongOptions: [{ option: "$y$", wrongIdea: "A different symbol." }],
        }}
        seed="math-1"
        answered={false}
      />,
    );
    expect(screen.container.querySelector("[data-markdown-math]")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "x" })).toHaveAttribute("aria-label", "x");
  });

  it("renders multiline questions as markdown lists", async () => {
    await using screen = await render(
      <QuizCardTimelineCard
        quizCard={{ question: "Which runs pass?\n- a\n- b" }}
        seed="multiline-1"
        answered={false}
      />,
    );
    expect(screen.container.querySelectorAll("li")).toHaveLength(2);
  });
});
