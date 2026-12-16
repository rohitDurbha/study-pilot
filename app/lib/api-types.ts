/**
 * Shapes of the payloads the Flask backend sends and the dashboard passes
 * around. They mirror the JSON built in backend/routes, so a change to a route
 * reply should be made here too.
 */

/** A concept extracted by backend/knowledge_graph.py. */
export interface Concept {
  id: string;
  name: string;
  description: string;
  importance: number;
  prerequisites: string[];
}

export interface KnowledgeGraph {
  concepts: Concept[];
}

/** Progress stages a section moves through. */
export type SectionStatus = 'not_started' | 'in_progress' | 'read' | 'tested' | 'mastered';

/** The card above a section, from backend/study_visuals.py. */
export interface KeyIdeas {
  big_idea: string;
  terms: { term: string; definition: string }[];
  example: string;
  misconception: string;
}

interface VisualText {
  title: string;
  /** What the visual shows, read out and used when it cannot be drawn. */
  text: string;
}

export interface ChartVisual extends VisualText {
  type: 'chart';
  chart: 'bar' | 'line';
  unit: string;
  data: { label: string; value: number }[];
}

/** A diagram, a chart, or the description of a diagram that could not be drawn. */
export type SectionVisual =
  | (VisualText & { type: 'diagram'; code: string })
  | ChartVisual
  | (VisualText & { type: 'text' });

/** A study section as returned by POST /upload and GET /api/sections/<document_id>. */
export interface StudySection {
  id: string;
  title: string;
  content: string;
  order: number;
  concepts?: string[];
  prerequisites?: string[];
  estimated_read_min?: number;
  status?: SectionStatus | string;
  quiz_score?: number | null;
  /** What kind of material it is and how hard, from backend/study_kinds.py. */
  kind?: string;
  level?: string;
  key_ideas?: KeyIdeas | null;
  visuals?: SectionVisual[];
}

/** One row of GET /api/documents. */
export interface DocumentListItem {
  id: string;
  filename: string;
  created_at?: string | null;
}

/** Quiz results the study agent uses to point out weak areas. */
export interface QuizPerformance {
  total: number;
  correct: number;
  weak_concepts?: string[];
}

export interface TextData {
  title?: string;
  content: string;
  key_ideas?: KeyIdeas | null;
  visuals?: SectionVisual[];
}

export interface FlipCard {
  id: string;
  front: string;
  back: string;
}

export interface FlipCardSet {
  title?: string;
  cards?: FlipCard[];
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation?: string;
}

export interface QuizData {
  title: string;
  description?: string;
  questions: QuizQuestion[];
}

export interface MindmapNode {
  title: string;
  children?: MindmapNode[];
}

export interface MindmapData {
  title: string;
  root: MindmapNode;
}

export interface MiniGameChallenge {
  task: string;
  solution: string;
  uiType: string;
}

export interface MiniGameData {
  title: string;
  challenges: MiniGameChallenge[];
}

/** What the main display shows, tagged by the tab it belongs to. */
export type ContentData =
  | { type: 'text'; data: TextData }
  | { type: 'flipcard'; data: FlipCardSet }
  | { type: 'quiz'; data: QuizData }
  | { type: 'mindmap'; data: MindmapData }
  | { type: 'mini-game'; data: MiniGameData };

/** Reply of POST /upload once a file has been split into sections. */
export interface UploadReply {
  id: string;
  type: 'sectioned';
  data: {
    title: string;
    summary: string;
    sections: StudySection[];
    knowledge_graph?: KnowledgeGraph | null;
  };
}
