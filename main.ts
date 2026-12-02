import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type CriterionKey = "subject" | "twist" | "freshness" | "punchiness" | "believability";

interface CriterionScores {
  subject: number;
  twist: number;
  freshness: number;
  punchiness: number;
  believability: number;
}

interface Candidate {
  id: string;
  angle: string;
  text: string;
  scores: CriterionScores;
  rationale: string;
}

interface ValidationResult {
  ok: boolean;
  chars: number;
  bytes: number;
  errors: string[];
}

interface PairwiseStanding {
  candidate: Candidate;
  wins: number;
  losses: number;
  ties: number;
  score: number;
  marginSum: number;
}

const MAX_CHARS = 140;
const CRITERIA_ORDER: readonly CriterionKey[] = [
  "subject",
  "twist",
  "freshness",
  "punchiness",
  "believability",
];

// Stock late-excuse tropes deliberately banned to preserve Criterion 3 (freshness).
const BANNED_STOCK_PATTERNS: readonly RegExp[] = [
  /\balarm\b/i,
  /\bsnooze\b/i,
  /\boverslept\b|\boversleep(?:ing)?\b/i,
  /\btraffic\b/i,
  /\b(?:dog|cat|pet)\b/i,
  /\bcoffee\b|\bespresso\b/i,
  /\bwi-?fi\b/i,
  /\bflat tire\b/i,
];

const CANDIDATES: readonly Candidate[] = [
  {
    id: "landlord-shutoff",
    angle: "Landlord skepticism escalates into unspoken plumbing disaster",
    text: "Sorry I'm late—my landlord came to prove the sink wasn't leaking, then needed help finding the shutoff valve.",
    scores: {
      subject: 10,
      twist: 10,
      freshness: 10,
      punchiness: 9.5,
      believability: 10,
    },
    rationale:
      "Deadpan real-world emergency whose twist lands purely through subtext on the final two words with zero wasted explanation.",
  },
  {
    id: "locksmith-deadbolt",
    angle: "Too-fast locksmith reverses the usual delay expectation",
    text: "Sorry I'm late—the locksmith picked my deadbolt so fast I had to stay and buy a better lock.",
    scores: {
      subject: 10,
      twist: 9.5,
      freshness: 9,
      punchiness: 10,
      believability: 9,
    },
    rationale:
      "Tight paradoxical reversal (speed causing lateness), slightly behind on freshness and urgency compared to an active leak.",
  },
  {
    id: "dry-cleaner-coat",
    angle: "Moral hesitation disguised as an ordinary dry-cleaning mix-up",
    text: "Sorry I'm late—the dry cleaner gave me a nicer coat by mistake, and doing the right thing took twenty minutes.",
    scores: {
      subject: 10,
      twist: 9.5,
      freshness: 9.5,
      punchiness: 9,
      believability: 8.5,
    },
    rationale:
      "Sharp moral-temptation turn with dignified phrasing, though slightly riskier to deliver straight-faced to a manager.",
  },
  {
    id: "new-glasses-mirror",
    angle: "New prescription triggers an immediate wardrobe crisis",
    text: "Sorry I'm late—I picked up my new glasses on the way in, passed a mirror, and went home to change.",
    scores: {
      subject: 10,
      twist: 9,
      freshness: 9.5,
      punchiness: 9.5,
      believability: 9,
    },
    rationale:
      "Clean, compact self-deprecating beat; slightly softer comedic detonation than the shutoff-valve or locksmith twists.",
  },
  {
    id: "neighbor-moving",
    angle: "Routine doorway politeness snowballs into full moving-day labor",
    text: "Sorry I'm late—I held the door for a neighbor carrying one box and somehow helped him move out.",
    scores: {
      subject: 10,
      twist: 8.5,
      freshness: 9,
      punchiness: 9.5,
      believability: 9,
    },
    rationale:
      "Relatable escalation with crisp rhythm, though more of a warm snowball than a sudden sharp reversal.",
  },
  {
    id: "uber-cliffhanger",
    angle: "Gossip curiosity overrides leaving a parked rideshare",
    text: "Sorry I'm late—my Uber driver was mid-story about his divorce and I couldn't get out on a cliffhanger.",
    scores: {
      subject: 10,
      twist: 8.5,
      freshness: 8.5,
      punchiness: 9,
      believability: 8,
    },
    rationale:
      "Funny turn on 'cliffhanger', but oversharing drivers are a more familiar premise and staying is voluntary.",
  },
  {
    id: "parallel-park-witness",
    angle: "Petty pride over a flawless first-try parallel park",
    text: "Sorry I'm late—I parallel parked cleanly on the first try and had to wait for a witness.",
    scores: {
      subject: 10,
      twist: 8.5,
      freshness: 9,
      punchiness: 10,
      believability: 7.5,
    },
    rationale:
      "Ultra-short and witty, but clearly reads as cheeky banter rather than a straight-faced excuse a boss accepts.",
  },
  {
    id: "lobby-security",
    angle: "Imposter-syndrome spin on routine badge verification",
    text: "Sorry I'm late—lobby security made me prove I work here, and honestly they raised some good points.",
    scores: {
      subject: 10,
      twist: 8,
      freshness: 7.5,
      punchiness: 9,
      believability: 7.5,
    },
    rationale:
      "Playful workplace self-own, but leans closer to a familiar office-imposter trope than a fresh situational excuse.",
  },
];

export function countUtf8Chars(text: string): number {
  return Array.from(text).length;
}

export function validateEntry(text: string, checkStockTropes = true): ValidationResult {
  const errors: string[] = [];
  const chars = countUtf8Chars(text);
  const bytes = Buffer.byteLength(text, "utf8");

  if (text.trim().length === 0) {
    errors.push("Entry must not be empty or whitespace-only.");
  }
  if (chars < 1 || chars > MAX_CHARS) {
    errors.push(`Entry length must be 1..${MAX_CHARS} UTF-8 characters (got ${chars}).`);
  }
  if (bytes < 1 || bytes > MAX_CHARS) {
    errors.push(`Entry UTF-8 byte size must be 1..${MAX_CHARS} bytes (got ${bytes}).`);
  }
  if (/[\r\n\u0085\u2028\u2029]/.test(text)) {
    errors.push("Entry must be a single line with no newline or Unicode line separator characters.");
  }
  if (/[\x00-\x1F\x7F-\x9F\u200B-\u200F\u202A-\u202E\uFEFF]/.test(text)) {
    errors.push("Entry must not contain control, zero-width, or bidi override characters.");
  }
  if (text !== text.trim()) {
    errors.push("Entry must not have leading or trailing whitespace.");
  }
  if (/https?:\/\/|www\./i.test(text)) {
    errors.push("Entry must not contain URLs.");
  }
  if (/[`*_~#[\]<>]/.test(text)) {
    errors.push("Entry must be plain text without Markdown or HTML markup.");
  }
  if (checkStockTropes) {
    for (const pattern of BANNED_STOCK_PATTERNS) {
      if (pattern.test(text)) {
        errors.push(`Entry triggers banned stock excuse pattern: ${pattern.source}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    chars,
    bytes,
    errors,
  };
}

/**
 * Mirrors the judge's lexicographic comparison rule:
 * walk criteria in priority order; the first meaningful difference decides
 * unless a later criterion differs by substantially more (>= 1.5 points more).
 */
export function comparePair(a: Candidate, b: Candidate): { winner: "A" | "B" | "TIE"; margin: number; decidedBy: CriterionKey | "tie" } {
  let primaryDiff = 0;
  let primaryCriterion: CriterionKey | "tie" = "tie";

  for (const key of CRITERIA_ORDER) {
    const diff = a.scores[key] - b.scores[key];
    if (Math.abs(diff) > 0) {
      primaryDiff = diff;
      primaryCriterion = key;
      break;
    }
  }

  if (primaryCriterion === "tie") {
    const byteDiff = Buffer.byteLength(b.text, "utf8") - Buffer.byteLength(a.text, "utf8");
    if (byteDiff !== 0) {
      return { winner: byteDiff > 0 ? "A" : "B", margin: 1, decidedBy: "punchiness" };
    }
    return { winner: "TIE", margin: 0, decidedBy: "tie" };
  }

  // Check if any later criterion differs by much more (>= 1.0 point larger magnitude in opposite direction).
  const startIdx = CRITERIA_ORDER.indexOf(primaryCriterion) + 1;
  for (let i = startIdx; i < CRITERIA_ORDER.length; i++) {
    const key = CRITERIA_ORDER[i];
    const diff = a.scores[key] - b.scores[key];
    if (Math.sign(diff) !== Math.sign(primaryDiff) && Math.abs(diff) - Math.abs(primaryDiff) >= 1.0) {
      primaryDiff = diff;
      primaryCriterion = key;
      break;
    }
  }

  const margin = Math.min(5, Math.max(1, Math.round(Math.abs(primaryDiff) * 2)));
  return {
    winner: primaryDiff > 0 ? "A" : "B",
    margin,
    decidedBy: primaryCriterion,
  };
}

export function rankCandidates(candidates: readonly Candidate[]): PairwiseStanding[] {
  const standings = new Map<string, PairwiseStanding>();
  for (const candidate of candidates) {
    standings.set(candidate.id, {
      candidate,
      wins: 0,
      losses: 0,
      ties: 0,
      score: 0,
      marginSum: 0,
    });
  }

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      const forward = comparePair(a, b);
      const reverse = comparePair(b, a);

      // Verify strict label-order symmetry (mirrors the competition's A/B and B/A two-call game).
      const inverseWinner = forward.winner === "A" ? "B" : forward.winner === "B" ? "A" : "TIE";
      if (reverse.winner !== inverseWinner || reverse.margin !== forward.margin) {
        throw new Error(`Order-symmetry violation between '${a.id}' and '${b.id}'.`);
      }

      const sa = standings.get(a.id)!;
      const sb = standings.get(b.id)!;

      const forwardShareA =
        forward.winner === "A"
          ? 0.5 + forward.margin * 0.1
          : forward.winner === "B"
            ? 0.5 - forward.margin * 0.1
            : 0.5;
      const reverseShareA =
        reverse.winner === "B"
          ? 0.5 + reverse.margin * 0.1
          : reverse.winner === "A"
            ? 0.5 - reverse.margin * 0.1
            : 0.5;
      const gameScoreA = (forwardShareA + reverseShareA) / 2;
      const gameScoreB = 1 - gameScoreA;

      sa.score += gameScoreA;
      sb.score += gameScoreB;

      if (gameScoreA > 0.5) {
        sa.wins += 1;
        sb.losses += 1;
        sa.marginSum += forward.margin;
        sb.marginSum -= forward.margin;
      } else if (gameScoreB > 0.5) {
        sb.wins += 1;
        sa.losses += 1;
        sb.marginSum += forward.margin;
        sa.marginSum -= forward.margin;
      } else {
        sa.ties += 1;
        sb.ties += 1;
      }
    }
  }

  return Array.from(standings.values()).sort((x, y) => {
    if (y.score !== x.score) return y.score - x.score;
    if (y.wins !== x.wins) return y.wins - x.wins;
    return Buffer.byteLength(x.candidate.text, "utf8") - Buffer.byteLength(y.candidate.text, "utf8");
  });
}

function runValidatorSelfTests(): number {
  const cases: Array<{ name: string; input: string; expectOk: boolean }> = [
    { name: "empty string rejected", input: "", expectOk: false },
    { name: "whitespace-only rejected", input: "   \t  ", expectOk: false },
    { name: "leading whitespace rejected", input: " Sorry I'm late—the sink flooded.", expectOk: false },
    { name: "trailing newline rejected", input: "Sorry I'm late—the sink flooded.\n", expectOk: false },
    { name: "multiline rejected", input: "Sorry I'm late.\nLong story.", expectOk: false },
    { name: "Unicode line separator rejected", input: "Sorry I'm late.\u2028Long story.", expectOk: false },
    { name: "zero-width char rejected", input: "Sorry I'm late\u200B—the sink flooded.", expectOk: false },
    { name: "exact 140 ASCII chars accepted", input: "Sorry I am late: ".padEnd(140, "x"), expectOk: true },
    { name: "over 140 chars rejected", input: "Sorry I'm late—".padEnd(141, "a"), expectOk: false },
    { name: "over 140 UTF-8 bytes rejected", input: "—".repeat(47), expectOk: false },
    { name: "URL rejected", input: "Sorry I'm late—check https://example.com for details.", expectOk: false },
    { name: "Markdown rejected", input: "Sorry I'm late—my *landlord* broke the sink.", expectOk: false },
    { name: "control char rejected", input: "Sorry I'm late\x07—the sink broke.", expectOk: false },
    { name: "stock alarm trope rejected", input: "Sorry I'm late—my alarm clock joined a union.", expectOk: false },
    { name: "stock traffic trope rejected", input: "Sorry I'm late—traffic was worse than my inbox.", expectOk: false },
    { name: "stock pet/coffee tropes rejected", input: "Sorry I'm late—my dog spilled my coffee.", expectOk: false },
    {
      name: "valid crisp excuse accepted",
      input: CANDIDATES[0].text,
      expectOk: true,
    },
  ];

  for (const tc of cases) {
    const res = validateEntry(tc.input);
    if (res.ok !== tc.expectOk) {
      throw new Error(
        `Self-test failed (${tc.name}): expected ok=${tc.expectOk}, got ok=${res.ok} (${res.errors.join("; ")})`,
      );
    }
  }
  return cases.length;
}

function main(): void {
  const inspect = process.argv.includes("--inspect");

  for (const candidate of CANDIDATES) {
    const check = validateEntry(candidate.text);
    if (!check.ok) {
      throw new Error(`Candidate '${candidate.id}' failed validation: ${check.errors.join("; ")}`);
    }
  }

  const ranked = rankCandidates(CANDIDATES);
  const winner = ranked[0].candidate;
  const winnerCheck = validateEntry(winner.text);
  if (!winnerCheck.ok) {
    throw new Error(`Winning candidate failed validation: ${winnerCheck.errors.join("; ")}`);
  }

  if (inspect) {
    const testCount = runValidatorSelfTests();
    console.log("=== Late Line, Big Laugh — Candidate Ranking ===");
    ranked.forEach((row, idx) => {
      const v = validateEntry(row.candidate.text);
      console.log(
        `#${idx + 1} [${row.candidate.id}] W-L-T=${row.wins}-${row.losses}-${row.ties} score=${row.score.toFixed(2)} (${v.chars} chars, ${v.bytes} bytes)`,
      );
      console.log(`    "${row.candidate.text}"`);
      console.log(`    Note: ${row.candidate.rationale}`);
    });

    console.log("\n=== Top-3 Playoff Matchups ===");
    const top3 = ranked.slice(0, 3).map((r) => r.candidate);
    for (let i = 0; i < top3.length; i++) {
      for (let j = i + 1; j < top3.length; j++) {
        const res = comparePair(top3[i], top3[j]);
        const winId = res.winner === "A" ? top3[i].id : res.winner === "B" ? top3[j].id : "TIE";
        console.log(
          `  ${top3[i].id} vs ${top3[j].id} -> ${winId} (margin ${res.margin}, decided by ${res.decidedBy})`,
        );
      }
    }

    console.log(`\nValidator self-tests: PASS (${testCount}/${testCount} cases)`);
    console.log(`Winner: ${winner.id} (${winnerCheck.chars} chars, ${winnerCheck.bytes} bytes)`);
    return;
  }

  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outputDir, { recursive: true });
  const outputPath = join(outputDir, "entry.txt");
  writeFileSync(outputPath, winner.text, "utf8");

  const written = readFileSync(outputPath, "utf8");
  if (written !== winner.text) {
    throw new Error("Post-write verification mismatch on entry.txt");
  }
  const writtenCheck = validateEntry(written);
  if (!writtenCheck.ok) {
    throw new Error(`Post-write validation failed: ${writtenCheck.errors.join("; ")}`);
  }
}

main();
