// "Who are you?" for people who host or plan. Used by the profile in For You and by the host dashboard's welcome.
// The same roles as the top bar's menu on the website (the optional third item is the small tag shown beside a role).
export const HOST_KINDS = [
  ["PBJ Select Host", "Interested in becoming one", "Interested to be"],
  ["Host", "Workshops, gigs, classes, nights"],
  ["Spontaneous Planner", "On-the-whim plans, group hangouts, best jams"],
  ["Venue", "A space that hosts nights"],
  ["Brand", "Pop-ups and sponsored nights"],
  ["Sponsor", "Back events you believe in"],
];
/** A thin line drawing for each role, on its card in For You (the inside of a 24x24 svg). */
export const KIND_ICON = {
  "PBJ Select Host": '<path d="M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8-5 2.8 1.1-5.5L4 9.7l5.6-.7z"/>',
  Host: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>',
  "Spontaneous Planner": '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  Venue: '<path d="M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5"/>',
  Brand: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
  Sponsor: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
};
// Roles saved under their old names still count
const OLD_KINDS = { "PBJ Exclusive Host": "PBJ Select Host", "Artist or teacher": "Host", "Venue or studio": "Venue", "Club or group": "Host", "Just me": "Spontaneous Planner" };
export const currentKind = (k) => (Object.hasOwn(OLD_KINDS, k) ? OLD_KINDS[k] : k) || "";
