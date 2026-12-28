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

export interface VisitorStatusRow {
  returning_visitor: number;
  new_visitor: number;
}

export interface BusiestDaysRow {
  weekday: number;
  hour: number;
  sessions: number;
}

export interface PropertyPathsRow {
  event_name: string;
  path: string;
  data_type: string;
}
