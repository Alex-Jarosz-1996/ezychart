// Recharts sizes a chart from its container, which it can only measure after
// the first render. A positive starting size avoids its "width(-1)" warning;
// the real size replaces it straight away.
export const INITIAL_CHART_SIZE = { width: 1, height: 1 }
