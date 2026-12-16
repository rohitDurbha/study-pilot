"""Splitting a document into parts that fit the free tiers."""

import document_parts as parts


def test_code_fences_and_tables_stay_whole():
    code = "```python\nfor i in range(3):\n\n    print(i)\n```"
    table = "| a | b |\n| - | - |\n| 1 | 2 |"
    assert parts.blocks(f"Intro\n\n{code}\n\n{table}\n") == ["Intro", code, table]


def test_parts_stay_under_the_limit_and_lose_nothing():
    text = "\n\n".join(f"word{i} " + "x" * 300 for i in range(200))
    packed = parts.pack(text, 5_000)
    assert max(len(p) for p in packed) <= 5_500
    assert "\n\n".join(packed) == text


def test_a_part_ends_before_a_heading_whose_topic_would_not_fit():
    text = "# One\n\n" + "a" * 600 + "\n\n# Two\n\n" + "\n\n".join(["b" * 300] * 3)
    packed = parts.pack(text, 1_000)
    assert packed[0].endswith("a") and packed[1].startswith("# Two")


def test_one_huge_paragraph_is_cut_between_sentences():
    packed = parts.pack("A short sentence here. " * 400, 1_000)
    assert all(p.rstrip().endswith(".") for p in packed)
    assert max(len(p) for p in packed) <= 1_100


def test_longer_documents_get_larger_parts_before_anything_is_cut():
    text = "\n\n".join(["y" * 500] * 180)
    document = parts.split(text)
    assert len(document.parts) <= parts.MAX_PARTS and document.cut_percent == 0
    assert max(len(p) for p in document.parts) > parts.PART_CHARS
    assert parts.split("  \n ").parts == []
    assert len(parts.halves("\n\n".join(["z" * 400] * 10))) == 2
