// "Previous / Page 2 of 53 / Next" for the full-list pages. Plain links, so every page is one click
// away and works without JavaScript. Owner: web-weight.
import styles from "./checker.module.css";

export function Pager({ page, pages, href, label }: { page: number; pages: number; href: (page: number) => string; label: string }) {
  if (pages <= 1) return null;
  return (
    <nav className={styles.pager} aria-label={label}>
      {page > 1 ? (
        <a href={href(page - 1)} rel="prev">
          Previous page
        </a>
      ) : (
        <span aria-hidden="true" />
      )}
      <span>
        Page {page.toLocaleString("en-US")} of {pages.toLocaleString("en-US")}
      </span>
      {page < pages ? (
        <a href={href(page + 1)} rel="next">
          Next page
        </a>
      ) : (
        <span aria-hidden="true" />
      )}
    </nav>
  );
}
