export interface VisitorsCountRow {
  date: string;
  visitors: number;
}

export interface SessionsCountRow {
  date: string;
  sessions: number;
}

export interface PageViewCountTopURLRow {
  viewCount: number;
  url: string;
}

export interface PageViewCountTopReferrerRow {
  viewCount: number;
  referrer: string;
}
