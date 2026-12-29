import { describe, expect, it } from "vitest";
import { previewAuthHeaders } from "../client/src/lib/authHeaders";
import { COOKIE_NAME } from "../shared/const";
describe("preview auth headers", () => {
  it("uses only the exact app cookie from the existing session mirror", () => {
    expect(
      previewAuthHeaders({
        getItem: () =>
          `other=not-a-token; ${COOKIE_NAME}=synthetic-token; path=/`,
      })
    ).toEqual({ Authorization: "Bearer synthetic-token" });
  });
  it("does not forward unrelated or empty cookies", () => {
    expect(
      previewAuthHeaders({ getItem: () => `other=abc; ${COOKIE_NAME}=` })
    ).toEqual({});
    expect(previewAuthHeaders({ getItem: () => null })).toEqual({});
  });
  it("keeps cookie flow available when session storage is denied", () => {
    expect(
      previewAuthHeaders({
        getItem: () => {
          throw new Error("storage denied");
        },
      })
    ).toEqual({});
  });
});
