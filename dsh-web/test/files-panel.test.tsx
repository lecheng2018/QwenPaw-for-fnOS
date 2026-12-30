import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  tree: vi.fn(),
  fileContent: vi.fn(),
  saveFile: vi.fn(),
  fileDownloadUrl: vi.fn(),
}));

vi.mock("../src/api/qwenpaw", () => ({
  qp: {
    tree: mocks.tree,
    fileContent: mocks.fileContent,
    saveFile: mocks.saveFile,
    fileDownloadUrl: mocks.fileDownloadUrl,
  },
}));

import { FilesPanel } from "../src/components/RightDock";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("FilesPanel file switching", () => {
  beforeEach(() => {
    mocks.tree.mockReset().mockResolvedValue({
      path: "",
      entries: [
        { name: "a.txt", path: "/a.txt", kind: "file", size: 10 },
        { name: "b.txt", path: "/b.txt", kind: "file", size: 10 },
      ],
    });
    mocks.fileContent.mockReset();
    mocks.saveFile.mockReset();
    mocks.fileDownloadUrl.mockReset().mockReturnValue("#");
  });

  it("discards a slow earlier read and saves the currently selected file with its own etag", async () => {
    const readA = deferred<{ content: string; path: string; etag: string }>();
    const readB = deferred<{ content: string; path: string; etag: string }>();
    mocks.fileContent.mockImplementation((path: string) =>
      path === "/a.txt" ? readA.promise : readB.promise,
    );
    mocks.saveFile.mockResolvedValue({
      content: "B content",
      path: "/b.txt",
      etag: "etag-b-2",
    });

    render(<FilesPanel />);
    await screen.findByText("a.txt");

    // Open A then immediately open B before A's read resolves.
    fireEvent.click(screen.getByText("a.txt"));
    fireEvent.click(screen.getByText("b.txt"));

    await act(async () => {
      readB.resolve({ content: "B content", path: "/b.txt", etag: "etag-b" });
      await readB.promise;
    });
    expect(await screen.findByText("B content")).toBeTruthy();
    expect(screen.getByText("/b.txt")).toBeTruthy();

    // A's stale response arrives late: it must be ignored.
    await act(async () => {
      readA.resolve({ content: "A content", path: "/a.txt", etag: "etag-a" });
      await readA.promise;
    });
    await waitFor(() => {
      expect(screen.queryByText("A content")).toBeNull();
    });
    expect(screen.getByText("B content")).toBeTruthy();

    // Editing and saving must use B's path, content and ETag.
    fireEvent.click(screen.getByText("编辑"));
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => {
      expect(mocks.saveFile).toHaveBeenCalledTimes(1);
    });
    expect(mocks.saveFile).toHaveBeenCalledWith("/b.txt", "B content", "etag-b");
  });
});
