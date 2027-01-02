// Shapes returned by the Teachess API (src/teachess/api/serializers.py and app.py).

export type Classification = "ok" | "inaccuracy" | "mistake" | "blunder";
/** Finer verdict than Classification, decided by the API (src/teachess/engine/badges.py). */
export type Badge =
  | "brilliant"
  | "great"
  | "best"
  | "tricky"
  | "excellent"
  | "good"
  | "book"
  | "forced"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder";
/** The ones counted per game and per month (NOTABLE_BADGES in src/teachess/patterns/cards.py). */
export type NotableBadge = "brilliant" | "great" | "mistake" | "miss" | "blunder";
export type ErrorClass = Exclude<Classification, "ok">;
export type Phase = "opening" | "middlegame" | "endgame";
export type Color = "white" | "black";
export type Platform = "chesscom" | "lichess" | "pgn";
export type UserResult = "win" | "loss" | "draw" | "unknown";

export type ErrorCounts = Record<ErrorClass, number>;

/** What the player chose in Ajustes that changes what the server works out. */
export interface Preferences {
  count_casual: boolean; // casual games are always listed, but they may not count
  daily_exercises: number;
}

export interface Status {
  version: string;
  stockfish: boolean;
  engine_depth: number;
  default_users: Partial<Record<Platform, string | null>>;
  users: string[];
  games: number;
  games_analyzed: number;
  games_casual: number; // they do not count for the rating
  preferences: Preferences;
  published: boolean; // on the internet, with accounts: no Claude lesson nor paid coach
  updates: boolean; // the installed program, which can update itself
  coach: { web_enabled: boolean; model: string; mcp_command: string };
}

export interface GameSummary {
  acpl: number | null;
  accuracy: number | null; // 0-100
  opponent_accuracy: number | null;
  counts: ErrorCounts;
  user_moves: number;
}

export interface GameRow {
  id: number;
  platform: Platform;
  username: string;
  white: string;
  black: string;
  opponent: string;
  user_color: Color;
  user_elo: number | null; // as in the PGN: after the game on Chess.com
  opponent_elo: number | null;
  rating_change?: number | null; // points won or lost; null if unknown
  rated?: boolean | null; // false: a casual game; null: unknown; only in the list
  favorite?: boolean;
  counted?: boolean; // in the figures and the exercises; only in the list
  result: string;
  user_result: UserResult;
  played_at: string | null;
  sort_date: string; // orders games of the same day, also when only the day is known
  time_control: string | null;
  url: string | null;
  opening: string | null;
  analyzed_depth: number | null;
  summary: GameSummary | null;
  win_curve: number[]; // player's win probability, empty until analysed
  termination: string;
  full_moves: number;
  final_fen: string;
  last_move: { uci: string; badge: Badge } | null; // the one that led to final_fen; null: not analysed
  moment: GameMoment | null; // null: not analysed, or no serious error decided it
  badges: Partial<Record<Badge, number>>; // the player's notable moves
  slipped: boolean; // the player was clearly winning and did not win
}

/** The move that decided a game (src/teachess/patterns/cards.py). */
export interface GameMoment {
  ply: number;
  move: string; // "23...Nxe5"
  uci: string;
  fen: string; // after the move
  by_user: boolean;
  badge: Badge;
  why: string | null;
  names_best: boolean; // `why` names the best move, not the reply
  win_before: number; // player's win probability (0-100)
  win_after: number;
}

export interface GameList {
  games: GameRow[];
  average_accuracy: number | null; // null with several players or too few games
}

export interface Evaluation {
  text: string;
  cp: number | null;
  mate: number | null;
  white_win_pct: number;
  depth: number;
}

/** Why a move fails, read off Stockfish's lines (src/teachess/engine/explain.py). */
export interface Explanation {
  reason: string;
  text: string;
  line: string;
  moves: number | null;
  reveals_best: boolean; // the text names the best move
  marks: ExplanationMarks | null; // what to draw to show it
  sequence: ExplanationSequence | null; // the whole line, to play it on the board
}

/** Moves from where the line starts until everything the text says has happened. */
export interface ExplanationSequence {
  start_fen: string; // before the move if `reveals_best`, else after it
  steps: { san: string; uci: string; fen: string; created: CreatedTactic | null }[];
}

/** Arrows and squares that show an explanation on the board (src/teachess/engine/lines.py). */
export interface ExplanationMarks {
  /** Board they belong to: before the move, right after it, or further along the line. */
  position: "before" | "after" | "line";
  fen: string; // that board
  path: string; // moves that lead there ("14... Nd4 15. Qd1") when `position` is "line"
  arrows: MarkArrow[];
  squares: MarkSquare[];
}

/** What an arrow shows, each with its colour and seal. */
export type Motif = "mate" | "fork" | "attack" | "discovered" | "pin" | "skewer" | "trapped" | "defender";

/** What a move has just set up, in one drawing (src/teachess/engine/created.py). */
export interface CreatedTactic {
  motif: Motif; // the main one
  text: string;
  marks: ExplanationMarks; // always on the board after the move
}

export interface MarkArrow {
  from: string;
  to: string;
  /** `attack` starts where the piece stands after the `reply` or `best` arrow, if there is one. */
  role: "reply" | "best" | Motif;
}

export interface MarkSquare {
  square: string;
  role:
    | "attacker"
    | "target"
    | "pinned"
    | "defender"
    | "king"
    | "weak_pawn"
    | "passed_pawn"
    | "outpost";
}

/** Whether the player could have seen a mistake; null when in between or without a rating. */
export type Level = "visible" | "reach" | "hard";

export interface MoveAnalysis {
  eval_before: Evaluation;
  eval_after: Evaluation;
  best_move_san: string | null;
  best_move_uci: string | null;
  engine_line: string;
  win_loss: number;
  accuracy: number; // of this move alone, 0-100
  cp_loss: number;
  classification: Classification;
  badge: Badge;
  explanation: Explanation | null;
  level: Level | null; // for the rating of who moved
  phase: Phase;
}

export interface GameMove {
  ply: number;
  move_number: number;
  color: Color;
  by_user: boolean;
  label: string;
  san: string;
  uci: string;
  fen_before: string;
  fen_after: string;
  clock_seconds: number | null;
  created: CreatedTactic | null;
  analysis: MoveAnalysis | null;
  /** Only in variations: waiting for a first answer, or with a quick one being checked. */
  pending?: "first" | "refining";
}

/** A game while it is being analysed: the moves already judged, in order. */
export interface LiveAnalysis {
  start_eval: Evaluation | null;
  moves: { ply: number; analysis: MoveAnalysis }[];
  analyzed: boolean; // saved: the whole game can be asked for
  working: boolean; // it is being analysed in the background, or waits for its turn
}

/** What only the list of games carries. */
type ListOnly = "termination" | "full_moves" | "final_fen" | "last_move" | "moment" | "badges" | "slipped";

export interface GameDetail extends Omit<GameRow, ListOnly> {
  /** Rating the play of each side was worth in this game; null without enough moves. */
  game_ratings: { own: number | null; rival: number | null } | null;
  start_fen: string;
  start_eval: Evaluation | null;
  moves: GameMove[];
  book: BookExit | null; // null if the game never was in the opening book
  refining: boolean; // quick analysis on screen: the full one is on its way
  story: GameStoryText | null; // null until analysed
  lesson: GameLesson | null; // null until analysed
  exercises: number; // own mistakes of this game that can be practised
}

/** One thing to learn from a game (src/teachess/coach/lesson.py). */
export interface GameLesson {
  kind: "clock" | "mistake" | "good" | "clean";
  title: string; // what to do next time
  text: string; // what happened
  habit: string | null; // how often it happens, if it does
  ply: number | null; // null: the whole game
  names_best: boolean; // `text` names the best move, not the reply
}

export interface LatestLesson {
  game: { id: number; opponent: string; outcome: Outcome | null; user_color: Color; played_at: string | null } | null;
  lesson: GameLesson | null;
}

/** How the game went (src/teachess/patterns/story.py). `ply`: the move that decided it. */
export interface GameStoryText {
  text: string;
  ply: number | null;
  before: string | null;
  why: string | null;
  after: string;
  average_accuracy: number | null; // the player's usual one; null with too few games
}

export interface OpeningMove {
  san: string;
  uci: string;
  fen: string; // after the move
}

export interface SideTime {
  avg_seconds: number;
  longest: { ply: number; seconds: number };
  left_seconds: number;
}

/** A mistake about mate or material, by either side. */
export interface TacticSeen {
  ply: number;
  by_user: boolean;
  kind: "allowed" | "missed";
  theme: string;
  punished: boolean | null; // whether the other side took the chance
}

/** One game in depth (src/teachess/patterns/insights.py). */
export interface GameInsights {
  opening: { family: string | null; line: OpeningMove[]; record: ResultRecord };
  phases: {
    phase: Phase;
    moves: number;
    accuracy: number | null;
    opponent_accuracy: number | null;
    serious_errors: number;
    opponent_serious_errors: number;
    avg_seconds: number | null;
  }[];
  time: {
    base_seconds: number;
    you: SideTime;
    opponent: SideTime | null;
    hasty_errors: number[]; // plies
    quick_seconds: number;
    time_trouble_ply: number | null;
  } | null; // null without clocks
  tactics: TacticSeen[];
}

export interface PlayerOpening extends ResultRecord {
  opening: string;
  color: Color;
  accuracy: number | null;
  decided_early: number; // not won because of a mistake before move 16
  line: OpeningMove[];
  recent: GameLink[];
}

export interface GameLink {
  game_id: number;
  opponent: string;
  outcome: "win" | "draw" | "loss";
  played_at: string | null;
}

type Tally = Pick<ResultRecord, "games" | "wins" | "draws" | "losses">;

export interface TreeMove extends Tally {
  san: string;
  uci: string;
  to: number; // the position it reaches
}

/** A position the player has reached at least twice with one colour (patterns/opening_tree.py). */
export interface TreePosition extends Tally {
  fen: string;
  opening: string | null; // the opening it gives its name to
  moves: TreeMove[]; // most played first
  once: number; // games that left it with a move played a single time
  recent: number[]; // ids of the latest games
}

export interface OpeningTree {
  time_classes: string[]; // of every game, whatever the filter
  positions: TreePosition[]; // the first one is the start; none without games
  games: Record<string, GameLink>; // those in `recent`
}

export interface OpeningList {
  time_classes: string[]; // of every game, whatever the filter
  openings: PlayerOpening[];
}

export interface GameExercises {
  game_id: number;
  opponent: string;
  exercises: Exercise[];
}

/** Where the game leaves the known openings (src/teachess/engine/book.py). */
export interface BookExit {
  eco: string | null;
  name: string | null; // last named opening reached, in English as in the Lichess dataset
  last_ply: number; // last move in the book
  exit_ply: number | null; // first move out of it; null if the game ended in the book
  exit_by_user: boolean | null;
  alternatives: string[]; // SAN moves that stayed in the book; empty if the known line ended
}

export type JobStatus = "queued" | "running" | "done" | "error";

export interface ImportResult {
  game_id: number | null; // when it is a single game
  username: string;
  new: number;
  existing: number;
  skipped: number;
  analysis?: AnalysisResult;
  analysis_error?: string;
}

export interface AnalysisResult {
  analyzed: number;
  depth: number;
  game_ids: number[];
}

export interface Job<R = unknown> {
  id: string;
  kind: "import" | "analysis" | "sync" | "refine";
  status: JobStatus;
  current: number;
  total: number;
  message: string;
  result: R | null;
  error: string | null;
  game_id: number | null; // the one game it brought, known before it is analysed
  created_at: number;
}

/** What came of a pasted game: it is stored, or Chess.com has to publish it first. */
export interface PastedGame {
  waiting_for: string | null; // its number on Chess.com
  game_id: number | null;
  job: Job<AnalysisResult> | null; // null: it was already analysed
}

export interface PositionEvaluation {
  fen: string;
  side_to_move: Color;
  game_over?: boolean;
  result?: string;
  eval?: string;
  white_win_pct?: number;
  best_move?: string | null;
  engine_line?: string;
  depth?: number;
}

export interface MoveEvaluation {
  move: string;
  best_move: string | null;
  is_best: boolean;
  eval_before: string;
  eval_after: string;
  win_loss_pct: number;
  accuracy: number; // of this move alone, 0-100
  cp_loss: number;
  classification: Classification;
  acceptable: boolean; // good enough as an answer to an exercise
  badge: Badge;
  explanation: Explanation | null;
  created: CreatedTactic | null;
  best_move_uci: string | null;
  white_win_pct_before: number;
  white_win_pct_after: number;
  fen_after: string;
  best_reply_line: string;
  depth: number;
}

export type CoachEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "board"; board: TeacherBoard | null } // only the Teacher
  | {
      type: "done";
      refused: boolean;
      truncated: boolean;
      usage?: { input_tokens: number; output_tokens: number; cache_read_tokens: number };
    }
  | { type: "error"; message: string };

export type Outcome = "win" | "draw" | "loss";
export type TimeClass = "bullet" | "blitz" | "rapid" | "daily";

export interface ResultRecord {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  score_pct: number | null;
}

export interface KeyedRecord extends ResultRecord {
  key: string;
  value?: number; // filter value (weekday, day_block)
  min_gap?: number | null;
  max_gap?: number | null;
}

export interface PhaseRate {
  moves: number;
  serious_errors: number;
  serious_per_100: number | null;
  avg_win_loss_pct: number | null;
  counts?: ErrorCounts;
}

export interface FilterOptions {
  time_classes: string[];
  time_controls: string[];
  terminations: string[];
  openings: string[];
  first_date: string | null;
  last_date: string | null;
  games: number;
}

export interface PlayerStats {
  user: string;
  filter: Record<string, string | number>;
  options: FilterOptions;
  games_total: number;
  games_analysed: number;
  games_pending: number;
  recent_games: number; // how many of the latest ones tell how the player plays now
  summary: {
    record: ResultRecord;
    acpl: number | null;
    accuracy: number | null;
    avg_moves: number | null;
    ratings: {
      time_class: TimeClass;
      games: number;
      latest: number;
      peak: number;
      lowest: number;
      change: number;
      avg_opponent: number | null;
    }[];
    streaks: {
      current: { outcome: Outcome; games: number } | null;
      longest_win: number;
      longest_loss: number;
    };
  };
  results: {
    by_color: Record<Color, ResultRecord>;
    by_time_class: KeyedRecord[];
    by_time_control: KeyedRecord[];
    by_rating_diff: KeyedRecord[];
    by_weekday: KeyedRecord[];
    by_time_of_day: KeyedRecord[];
  };
  terminations: Record<Outcome, Record<string, number>>;
  errors: {
    moves: number;
    counts: ErrorCounts;
    per_game: Record<ErrorClass, number | null>;
    by_phase: Record<Phase, PhaseRate>;
    games_without_serious_errors: number;
  };
  openings: {
    opening: string;
    color: Color;
    games: number;
    wins: number;
    draws: number;
    losses: number;
    points: number;
    score_pct: number | null;
    accuracy: number | null;
    acpl: number | null;
    decided_early: number;
    last_game_id: number;
  }[];
  time: {
    avg_seconds_by_phase: Record<Phase, number | null>;
    think_time: { key: string; moves: number; serious_errors: number; serious_pct: number | null }[];
    low_clock_moves_pct: number | null;
    serious_per_100_low_clock: number | null;
    serious_per_100_otherwise: number | null;
    losses_on_time: number;
    wins_on_time: number;
    avg_clock_left_pct_end_of_losses: number | null;
  };
  decisive_errors: {
    not_won: number;
    with_decisive_error: number;
    by_move_number: { key: string; games: number }[];
    by_phase: Partial<Record<Phase, number>>;
    avg_move_number: number | null;
    avg_seconds_spent: number | null;
  };
  conversion: {
    winning_games: number;
    converted: number;
    conversion_pct: number | null;
    losing_games: number;
    saved: number;
    save_pct: number | null;
  };
  duration: Record<Outcome, number | null>;
  monthly: (ResultRecord & {
    month: string;
    accuracy: number | null;
    acpl: number | null;
    badge_games: number; // analysed games the badges come from
    badges: Record<NotableBadge, number>;
  })[];
  timeline: {
    game_id: number;
    played_at: string | null;
    opponent: string;
    user_color: Color;
    opening: string | null;
    termination: string;
    outcome: Outcome;
    rating_gap: number | null;
    rating: number | null;
    time_control: string | null;
    time_class: TimeClass;
    accuracy: number | null;
    game_rating: number | null; // rating the player's moves were worth
    acpl: number | null;
    blunders: number | null;
    mistakes: number | null;
  }[];
  skills: SkillRatings[];
  periods: Periods;
  sessions: Sessions;
  worst_games: {
    game_id: number;
    played_at: string | null;
    opponent: string;
    user_color: Color;
    outcome: Outcome;
    opening: string | null;
    counts: ErrorCounts;
    accuracy: number | null;
    acpl: number | null;
  }[];
}

export type SkillKey = "openings" | "blunders" | "tactics" | "conversion" | "clock";

/** An area of the game as a rating, against the rivals of the same games. */
export interface Skill {
  key: SkillKey;
  rating: number | null; // null without enough data
  you: number | null; // errors per game, or percentage of the chances taken
  rivals: number | null;
  cases: number | null; // the player's chances, for the percentages
}

export interface SkillRatings {
  time_class: TimeClass;
  games: number;
  rating: number; // the player's own
  areas: Skill[];
}

/** The rating the player wants to reach. */
export interface Goal {
  time_class: TimeClass;
  rating: number;
  start: number; // the rating when it was chosen
  set_at: string;
}

/** Some months of games. */
export interface Period {
  record: ResultRecord;
  analysed: number;
  rating: number | null; // at the end, in the time class compared
  accuracy: number | null;
  blunders_per_game: number | null;
  serious_by_phase: Record<Phase, number | null>; // mistakes and blunders per 100 moves
  conversion_pct: number | null;
  winning_games: number;
  time_losses_pct: number | null;
  losses: number;
}

export interface Periods {
  months: number;
  time_class: TimeClass | null;
  recent: Period;
  previous: Period;
  previous_since: string;
  previous_until: string;
  adjacent: boolean; // false: nothing was played right before, so it is an older period
}

/** Games played one after another, in the last twelve months. */
export interface Sessions {
  months: number;
  count: number;
  avg_games: number | null;
  longest: number;
  by_position: KeyedRecord[]; // first game, second…
  after_win: ResultRecord; // the game that follows a win, in the same session
  after_loss: ResultRecord;
  latest: {
    started_at: string;
    games: { game_id: number; outcome: Outcome; opponent: string }[];
    rating_change: number | null;
    accuracy: number | null;
  }[];
}

/** A game that shows a pattern; the position is there when a single move does. */
export interface Evidence {
  game_id: number;
  opponent: string;
  user_color: Color;
  move?: string; // "32.Qb3"
  fen_before?: string;
  classification?: Classification;
  win_loss_pct?: number;
  win_after_pct?: number;
}

export interface Finding {
  kind: string;
  title: string;
  summary: string;
  lesson: string;
  points_lost: number;
  games_affected: number;
  evidence: Evidence[];
}

export interface Diagnosis {
  user: string;
  games_total: number;
  games_analysed: number;
  window: { games: number; from: string | null; to: string | null };
  by_phase: Record<Phase, PhaseRate>; // in the games of the window
  findings: Finding[];
  notes: string[];
}

export interface Exercise {
  id: string;
  game_id: number;
  ply: number;
  opponent: string;
  played_at: string | null;
  color: Color;
  phase: Phase;
  fen: string;
  label: string;
  played_san: string;
  played_uci: string;
  best_san: string;
  best_uci: string;
  best_line: string;
  win_before: number; // player's win probability (0-100)
  win_after: number;
  explanation: Explanation | null;
  level: Level | null;
  review: boolean; // failed before
  thought: string | null; // what the player said they were thinking
}

export interface ExerciseAnswer {
  evaluation: MoveEvaluation | null; // null when asking for the solution
  solved: boolean;
  counted: boolean; // only the first answer of the day counts
  next_review: string | null;
}

export interface Today {
  user: string;
  exercises: Exercise[];
  progress: { done: number; solved: number; scheduled: number; next_review: string | null };
  focus: { phase: Phase | null; games: number; by_phase: Record<Phase, PhaseRate> };
  week: { day: string; done: number; solved: number }[]; // the last seven days, today last
  streak: number; // days in a row
}

export interface SyncResult {
  platforms: { platform: Platform; user: string; new?: number; analyzed?: number; error?: string }[];
  new: number;
  analyzed: number;
}

/** Who is using Teachess. The local app has no accounts. */
export interface Session {
  accounts: boolean;
  user: { username: string; owner: boolean; chesscom: string | null; lichess: string | null } | null;
}

/** The installed program and the latest published version (`latest`: null if up to date). */
export interface UpdateStatus {
  current: string;
  latest: string | null;
  state: "idle" | "downloading" | "installing";
  percent: number;
  error: string | null;
}

export interface SyncStatus {
  configured: boolean;
  interval_hours: number | null;
  next_run_at: number | null; // epoch seconds
  checked_at: number | null; // last look, not shown as a job, that found no new games
  job: Job<SyncResult> | null;
  users: Partial<Record<Platform, string>>;
  refining: number; // games still to be analysed, or redone at full depth, in the background
  history: number | null; // older games downloaded so far; null when not at it
}

export type TeacherAI = "claude" | "openrouter";

export interface TeacherInfo {
  enabled: boolean;
  available: boolean; // Claude Code is installed, or the free AI is connected
  ai: TeacherAI; // who answers
  choices: TeacherAI[]; // who could
}

export interface TeacherBoard {
  fen: string;
  orientation: Color;
  arrow: { uci: string; san: string } | null;
  caption: string;
  updated_at: string;
}

export type TerminalMessage =
  | { type: "output"; data: string }
  | { type: "exit"; code: number };

export interface MoveRef {
  game_id: number;
  ply: number;
  move: string; // "17.Na4"
  opponent: string;
}

/** An answer of the Teacher prepared from stored analysis, without AI. */
export interface TeacherAnswer {
  text: string;
  own_moves?: string[]; // moves in the text by the side that made the move asked about
  examples: MoveRef[];
}

export interface MoveQuestions {
  move: string;
  by_user: boolean;
  thought: string | null;
  questions: { id: string; text: string }[];
}

export interface GeneralQuestion {
  id: string;
  text: string;
  answer: TeacherAnswer;
}

export interface SaidThought extends MoveRef {
  played_at: string | null;
  text: string;
  updated_at: string;
}

export interface Supposition {
  kind: string;
  text: string;
  evidence: string;
  examples: MoveRef[];
  agrees: boolean | null; // null: not answered yet
}

/** What is remembered of the player, with the three levels of certainty kept apart. */
export interface PlayerMemory {
  user: string;
  games: number;
  said: SaidThought[];
  measured: { kind: string; title: string; text: string }[];
  supposed: Supposition[];
}
