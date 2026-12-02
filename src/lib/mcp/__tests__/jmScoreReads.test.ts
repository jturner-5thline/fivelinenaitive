import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lovable.dev/mcp-js", () => ({ defineTool: (tool: unknown) => tool }));
vi.mock("../supabase", () => ({
  requireAuth: vi.fn(() => null), supabaseForUser: vi.fn(() => ({})),
  textResult: (value: unknown) => value,
  errorResult: (message: string) => ({ isError: true, message }),
}));
vi.mock("../insightsReports", () => ({
  reportCompany: vi.fn(async () => "workspace"),
  readReportConfig: vi.fn(async () => ({})),
  getReportTab: vi.fn(async () => ({ tiles: [] })),
}));
import tool from "../tools/get-insights-dashboard-tab";
import { getReportTab } from "../insightsReports";
import { requireAuth } from "../supabase";
import { brandAwarenessValue, hydrateReport } from "../../insightsReports";

const ctx = { getUserId: () => "caller" } as Parameters<typeof tool.handler>[1];
const read = (view: "month" | "quarter", period: string) => tool.handler({
  tab: "jm", view, period, report_period: undefined, from: undefined, to: undefined,
}, ctx);

beforeEach(() => vi.clearAllMocks());
describe("JM AI Search Readiness read-only reads", () => {
  it.each([["month", "2026-11"], ["quarter", "2026-Q4"]] as const)(
    "routes %s reads through the existing JM report resolver", async (view, period) => {
      await read(view, period);
      expect(getReportTab).toHaveBeenCalledWith({}, "workspace", "jm", expect.objectContaining({ period }), {});
      expect(hydrateReport("jm", period).kpis.some(k => k.templateConfig?.metricSourceId === "ba-ai-search-readiness-score")).toBe(true);
      expect(tool.annotations.readOnlyHint).toBe(true);
    },
  );
  it("reads November independently and averages available Q4 months", () => {
    const rows = [{ month_key: "2026-10", value: 90 }, { month_key: "2026-11", value: 100 }];
    expect(brandAwarenessValue("ba-ai-search-readiness-score", rows, ["2026-11"], [])).toBe(100);
    expect(brandAwarenessValue("ba-ai-search-readiness-score", rows, ["2026-10", "2026-11", "2026-12"], ["2026-Q4"])).toBe(95);
    expect(brandAwarenessValue("ba-ai-search-readiness-score", [...rows, { month_key: "2026-Q4", value: 97 }], ["2026-10", "2026-11", "2026-12"], ["2026-Q4"])).toBe(97);
    expect(brandAwarenessValue("ba-ai-search-readiness-score", [], ["2026-11"], [])).toBeUndefined();
  });
  it("rejects mismatched periods without resolving a report", async () => {
    expect(await read("month", "2026-Q4")).toMatchObject({ isError: true });
    expect(getReportTab).not.toHaveBeenCalled();
  });
  it("rejects signed-out requests before reading a report", async () => {
    vi.mocked(requireAuth).mockReturnValueOnce({ isError: true, content: [{ type: "text", text: "Not authenticated" }] } as ReturnType<typeof requireAuth>);
    expect(await read("month", "2026-11")).toMatchObject({ isError: true });
    expect(getReportTab).not.toHaveBeenCalled();
  });
});