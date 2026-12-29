import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAttachmentRow, type ResolvedTarget } from "../attachmentTargets";
import { writeLenderRelated } from "../lenderRelatedWrites";

vi.mock("../lenderRelatedWrites", () => ({ writeLenderRelated: vi.fn() }));

const file = { name: "example.pdf", path: "user/record/example.pdf", size: 10, contentType: "application/pdf", category: "general", origin: "mcp_upload" };
const target = (type: ResolvedTarget["type"]): ResolvedTarget => ({ type, id: "record", name: "Example", companyId: "workspace", bucket: "bucket", folder: "user/record" });
function client() {
  const insert = vi.fn((row) => ({ select: () => ({ maybeSingle: async () => ({ data: { id: "attachment", ...row }, error: null }) }) }));
  const from = vi.fn(() => ({ insert }));
  return { sb: { from } as unknown as SupabaseClient, insert, from };
}

describe("deal attachment constraint mapping", () => {
  it.each([["gmail", "email_attachment"], ["google_drive", "single_upload"], ["mcp_upload", "single_upload"]])("maps %s to %s", async (origin, source) => {
    const { sb, insert } = client();
    await createAttachmentRow(sb, "user", target("deal"), { ...file, origin });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ deal_id: "record", source }));
  });
  it.each(["materials", "financials", "agreements", "other"])("preserves allowed category %s", async (category) => {
    const { sb, insert } = client();
    await createAttachmentRow(sb, "user", target("deal"), { ...file, category });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ category }));
  });
  it.each(["correspondence", "general", "unknown", ""])("maps unsupported category %s to other", async (category) => {
    const { sb, insert } = client();
    await createAttachmentRow(sb, "user", target("deal"), { ...file, category });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ category: "other" }));
  });
  it.each(["contact", "company"] as const)("leaves %s attachments unchanged", async (type) => {
    const { sb, insert } = client();
    await createAttachmentRow(sb, "user", target(type), { ...file, origin: "gmail", category: "correspondence" });
    expect(insert.mock.calls[0][0]).toMatchObject({ category: "correspondence" });
    expect(insert.mock.calls[0][0]).not.toHaveProperty("source");
  });
  it("leaves lender writes unchanged", async () => {
    const { sb, from } = client();
    vi.mocked(writeLenderRelated).mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify({ record: { id: "attachment" } }) }] });
    await createAttachmentRow(sb, "user", target("lender"), { ...file, source: "mcp", category: "correspondence" });
    expect(from).not.toHaveBeenCalled();
    expect(writeLenderRelated).toHaveBeenCalledWith(sb, "lender_attachments", "create", "record", undefined,
      { name: file.name, file_path: file.path, content_type: file.contentType, size_bytes: file.size, category: "correspondence" }, false, "mcp", undefined);
  });
});