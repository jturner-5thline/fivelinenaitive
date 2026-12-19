/**
 * Normalize a variety of LinkedIn inputs into a canonical profile URL.
 * Accepts: full URLs, "linkedin.com/in/handle", "in/handle", "@handle", or bare handles.
 * Returns null for empty input; returns the trimmed input as-is if it can't be normalized.
 */
export function normalizeLinkedInUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input).trim();
  if (!s) return null;

  // Strip surrounding quotes/whitespace
  s = s.replace(/^["'\s]+|["'\s]+$/g, '');

  // Already a full URL
  const urlMatch = s.match(/^https?:\/\/([^\s]+)$/i);
  if (urlMatch) {
    try {
      const u = new URL(s);
      if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
        // Force https + www + strip trailing slash & query/hash noise for /in/ paths
        const path = u.pathname.replace(/\/+$/, '');
        return `https://www.linkedin.com${path}`;
      }
      return s;
    } catch {
      // fall through
    }
  }

  // Strip leading protocol-less "www." or "linkedin.com"
  s = s.replace(/^@+/, '');
  const lower = s.toLowerCase();

  if (lower.startsWith('linkedin.com/') || lower.startsWith('www.linkedin.com/')) {
    const path = s.substring(s.indexOf('/')).replace(/\/+$/, '');
    return `https://www.linkedin.com${path}`;
  }

  // "in/handle", "pub/handle", "company/handle"
  const pathMatch = s.match(/^(in|pub|company|school)\/([^\/\s?#]+)/i);
  if (pathMatch) {
    return `https://www.linkedin.com/${pathMatch[1].toLowerCase()}/${pathMatch[2]}`;
  }

  // Bare handle -> assume /in/
  if (/^[a-zA-Z0-9\-_.%]+$/.test(s)) {
    return `https://www.linkedin.com/in/${s}`;
  }

  return s;
}

/**
 * Same as normalizeLinkedInUrl but bare handles resolve to /company/ instead of /in/.
 */
export function normalizeLinkedInCompanyUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = String(input).trim().replace(/^["'\s]+|["'\s]+$/g, '').replace(/^@+/, '');
  if (!s) return null;
  if (/^[a-zA-Z0-9\-_.%]+$/.test(s) && !/^https?:/i.test(s)) {
    return `https://www.linkedin.com/company/${s}`;
  }
  return normalizeLinkedInUrl(s);
}

/**
 * Compact display label for a LinkedIn URL, e.g. "linkedin.com/company/acme".
 */
export function formatLinkedInLabel(input: string | null | undefined): string | null {
  const url = normalizeLinkedInUrl(input);
  if (!url) return null;
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
}

/**
 * URL to open for a stored LinkedIn value: values that already start with
 * http(s):// are opened as stored, anything else is normalized first.
 */
export function linkedInOpenUrl(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  return /^https?:\/\//i.test(raw) ? raw : normalizeLinkedInUrl(raw);
}
