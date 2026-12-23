export interface VisitorsCountRow {
  date: string;
  visitors: number;
}

export interface SessionsCountRow {
  date: string;
  sessions: number;
}

export interface PageViewCount {
  viewCount: number;
  url: string;
}
