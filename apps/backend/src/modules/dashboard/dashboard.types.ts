export interface VisitorsCountRow {
  date: string;
  visitors: number;
}

export interface SessionsCountRow {
  date: string;
  sessions: number;
}

export interface PageViewCountTopURLRow {
  page_views: number;
  url: string;
}

export interface PageViewCountTopReferrerRow {
  page_views: number;
  referrer: string | null;
}
