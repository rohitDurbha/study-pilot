"""The flashcard, quiz, mind map and game prompts for each kind of material.

Each prompt is the section text, what to make for that kind of material, who
it is for and the JSON shape the dashboard draws. The shape is the same for
every kind, so only the instructions differ. The extra text is a few hundred
characters, which keeps a prompt at the study text cap plus its reply under
Groq's 8K tokens a minute (tests/test_study_prompts.py checks it).
"""

import study_kinds as kinds

FLASHCARD_TITLES = {
    kinds.MATH: "Formulas and Worked Examples",
    kinds.PROGRAMMING: "Code and Concepts",
    kinds.HISTORY: "People, Events and Ideas",
    kinds.LANGUAGE: "Words in Context",
    kinds.PROCEDURE: "Steps and Reasons",
}
DEFAULT_FLASHCARD_TITLE = "Key Terms"

_CODE_RULE = "Put code in fenced Markdown blocks with real line breaks, at most 8 lines each."
_MATH_RULE = "Write formulas in LaTeX between dollar signs."

_FLASHCARDS = {
    kinds.MATH: f"""- Make about half the cards short practice problems. The back gives the solution step by step, then the answer
- Make the rest formulas and definitions, with what each symbol means
- {_MATH_RULE}""",
    kinds.SCIENCE: """- Front: a term, a process or a "What causes...?" question
- Back: a clear explanation of what it is and what it does, in 1-2 sentences""",
    kinds.PROGRAMMING: f"""- Make about half the cards short code snippets. The front shows the code and asks what it does or prints, the back answers and says why
- Make the rest terms, commands or syntax with a one-line example
- {_CODE_RULE}""",
    kinds.HISTORY: """- Front: an event, person, work or idea, or a "When did...?" or "What led to...?" question
- Back: the date or period when the material gives one, and why it matters, in 1-2 sentences""",
    kinds.LANGUAGE: """- Front: a word or phrase in a full example sentence in the language being learned, with the word in **bold**
- Back: what it means, a translation of the sentence, and the gender, form or usage note if it helps""",
    kinds.BUSINESS: """- Front: a term, a framework or a short business situation
- Back: what it means or what applies, with a small concrete example, in 1-2 sentences""",
    kinds.PROCEDURE: """- Front: "What comes after...?", "Why do you...?" or a tool, setting or quantity in the procedure
- Back: the step or the reason, in 1-2 sentences""",
    kinds.GENERAL: """- Front: A specific term, concept name, or "What is...?" question
- Back: A clear, concise definition or explanation (1-2 sentences max)
- Focus on terms the student needs to memorize""",
}

_QUIZ = {
    kinds.MATH: f"""- Ask the student to solve problems like the ones in the content, with new numbers, and include one about choosing the right method
- Work each problem out before you write its options. The wrong options are the results of common mistakes
- The explanation is the solution step by step
- {_MATH_RULE}""",
    kinds.SCIENCE: """- Ask why something happens and what would change if a condition changed
- Include one question about reading evidence or an experiment""",
    kinds.PROGRAMMING: f"""- Make at least half of them "What does this code print?" or "Which line has the bug?" questions with a short snippet in the question
- Run each snippet in your head before you write its options, and explain the result line by line
- {_CODE_RULE}""",
    kinds.HISTORY: """- Ask about causes and effects, the order of events and what changed because of them
- Include one question that puts events in the right order""",
    kinds.LANGUAGE: """- Ask for the word or form that completes a sentence in the language being learned, with the gap written as ____
- Include one question on what a sentence means
- The explanation gives the rule and a translation""",
    kinds.BUSINESS: """- Give a short realistic situation and ask for the best decision or the concept that applies
- Include one question with a small calculation when the content has numbers""",
    kinds.PROCEDURE: """- Ask what comes next, what must happen before a step, and what goes wrong when a step is skipped
- Include one question that puts steps in the right order""",
    kinds.GENERAL: """- Ask "Why does X happen?" not "What is X?"
- Ask "In scenario Y, what would happen?" not "Define Y"
- Ask "What is the relationship between X and Y?"
- Include one question that requires comparing two concepts""",
}

_MINDMAP = {
    kinds.MATH: "Branch by method. Under each, put its formula, when to use it and one example.",
    kinds.SCIENCE: "Branch by process or part. Under each, put its causes, its stages and its results.",
    kinds.PROGRAMMING: "Branch by concept. Under each, put its syntax, a use for it and a common mistake.",
    kinds.HISTORY: "Branch by period or event in time order. Under each, put its causes and its effects.",
    kinds.LANGUAGE: "Branch by theme or grammar point. Under each, put words or forms with their meaning.",
    kinds.BUSINESS: "Branch by concept. Under each, put when it applies and an example.",
    kinds.PROCEDURE: "Branch by phase in order. Under each, put its numbered steps and what to check.",
    kinds.GENERAL: "Branch by main idea. Under each, put the details that support it.",
}

# What "task" and "solution" hold. The dashboard shows the tasks as chips to
# place on the solutions.
_GAME = {
    kinds.MATH: f"""'task' is the answer and 'solution' is the short problem it solves. No two problems share an answer. {_MATH_RULE}""",
    kinds.SCIENCE: "'task' is a term, part or process and 'solution' is what it does.",
    kinds.PROGRAMMING: "'task' is what a line of code prints or does and 'solution' is that line in `backticks`. No two lines share a result.",
    kinds.HISTORY: "'task' is an event, person or work and 'solution' is its date and what it led to.",
    kinds.LANGUAGE: "'task' is a word in the language being learned and 'solution' is a sentence in that language with ____ in its place, then the meaning of the word in brackets.",
    kinds.BUSINESS: "'task' is a term and 'solution' is a short situation that shows it.",
    kinds.GENERAL: "'task' is a keyword or term and 'solution' is its matching definition.",
}


def _content(text: str) -> str:
    return f'Content:\n"""\n{text}\n"""'


def _context(kind: str, level, audience) -> str:
    return (
        f"Kind of material: {kinds.KINDS[kind]}. Difficulty: {kinds.clean_level(level)}.\n"
        f"{kinds.audience_line(audience)}"
    )


def flashcards(text, kind=None, level=None, audience=None) -> str:
    kind = kinds.clean_kind(kind)
    return f"""You are creating flashcards for a student studying this material.
{_context(kind, level, audience)}

{_content(text)}

Create 5-7 flashcards.
{_FLASHCARDS[kind]}

Return as a raw JSON array only:
[{{"front": "...", "back": "..."}}]"""


def quiz(text, kind=None, level=None, audience=None) -> str:
    kind = kinds.clean_kind(kind)
    return f"""You are creating a comprehension quiz for a student.
{_context(kind, level, audience)}

{_content(text)}

Create 5-7 multiple choice questions that test UNDERSTANDING and APPLICATION, not just recall.
{_QUIZ[kind]}
- Make wrong options plausible, not obviously wrong

Each question needs: question, options (4), correctOptionIndex (0-3), explanation

Return as a raw JSON array only:
[{{"question": "...", "options": ["...", "...", "...", "..."], "correctOptionIndex": 2, "explanation": "..."}}]"""


def mindmap(text, kind=None, level=None, audience=None) -> str:
    kind = kinds.clean_kind(kind)
    return f"""You are drawing a mindmap for a student studying this material.
{_context(kind, level, audience)}

{_content(text)}

Create a mindmap in JSON format:
- A 'root' node with a string 'title'
- 'children' as an array of subtopics
- Each child can have its own children
- Keep every title under 8 words
- {_MINDMAP[kind]}

Return ONLY valid JSON in this exact format, no explanation:
{{
  "id": "mindmap-id",
  "type": "mindmap",
  "data": {{
    "title": "Mind Map Title",
    "root": {{
      "title": "Root Topic",
      "children": [
        {{
          "title": "Subtopic 1",
          "children": [...]
        }}
      ]
    }}
  }}
}}"""


def mini_game(text, kind=None, level=None, audience=None) -> str:
    kind = kinds.clean_kind(kind)
    if kind == kinds.PROCEDURE:
        task = (
            "Create an ordering mini-game. Pick 4-6 steps that only work in one order and list them as "
            "challenges in the right order. 'task' is the step in at most 12 words, without its number, "
            "and 'solution' is its place, such as \"Step 1\"."
        )
        ui_type = "order"
    else:
        task = f"Create a matching mini-game with 4-5 pairs. {_GAME[kind]} Keep both sides short."
        ui_type = "drag-drop"
    return f"""You are making a mini-game for a student studying this material.
{_context(kind, level, audience)}

{_content(text)}

{task}

Return ONLY valid JSON in this exact format, no explanation:
{{
  "id": "mini-game-id",
  "type": "mini-game",
  "data": {{
    "title": "Mini Game Title",
    "challenges": [
      {{"task": "...", "solution": "...", "uiType": "{ui_type}"}}
    ]
  }}
}}"""


def number_steps(game):
    """Label an ordering game's places itself, so the order never depends on the model's labels."""
    data = game.get("data") if isinstance(game, dict) else None
    challenges = data.get("challenges") if isinstance(data, dict) else None
    if isinstance(challenges, list):
        steps = [c for c in challenges if isinstance(c, dict) and c.get("task")]
        data["challenges"] = [
            {**step, "solution": f"Step {place}", "uiType": "order"} for place, step in enumerate(steps, 1)
        ]
    return game
