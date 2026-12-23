// UNH support is switched off, not deleted. While this is false:
//   - next.config.ts redirects /unh to the homepage
//   - the /api/unh/* routes return 404, and /api/rmp ignores school: "unh"
// The homepage no longer links to UNH; the version that did is tagged `with-unh`.
export const UNH_ENABLED = false;
