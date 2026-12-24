// GitHub lists an issue's comments oldest first, 100 to a page. The sheet job
// reads the drop-box issue (over 100 comments) for the newest comments: the
// last two pages, so a plan posted just as a page fills is not missed.
export function newestCommentPages(total: number, perPage = 100): number[] {
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  return [lastPage - 1, lastPage].filter((n) => n >= 1);
}
