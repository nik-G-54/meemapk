// One policy for both repositories; membership values come from the server,
// never from a JWT claim or client-supplied role/team/cohort.
export const AUDIENCES = ['organization', 'cohort', 'team'];
export const POST_TYPES = ['text', 'photo', 'meme', 'achievement', 'event', 'announcement','video','reel'];
export const isVideoType = type => type === 'video' || type === 'reel';
// Apply the feed kind before skip/limit, not in the client. Older normal posts
// keep their existing type and never need a data migration.
export const matchesFeed = (post,kind) => kind === 'reels' ? post.type === 'reel' : post.type !== 'reel';
export const feedKindFilter = kind => ({type:kind === 'reels' ? 'reel' : {$ne:'reel'}});
const groupValue = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80 ? value : null;
const membershipOrgId = membership => String(membership?.organizationId?._id ?? membership?.organizationId ?? '');
export function isActiveMember(membership, organizationId) {
  return membership?.active === true && ['admin', 'member'].includes(membership.role) && membershipOrgId(membership) === String(organizationId);
}
export function canPublishType(membership, organizationId, type) {
  return isActiveMember(membership, organizationId) &&
    ['admin', 'member'].includes(membership.role) && POST_TYPES.includes(type) &&
    (type !== 'announcement' || membership.role === 'admin');
}
export function resolveAudience(membership, organizationId, audience) {
  if (!isActiveMember(membership, organizationId) || !AUDIENCES.includes(audience)) return null;
  if (audience === 'organization') return { audience, audienceGroup: '' };
  const audienceGroup = groupValue(membership[audience]);
  return audienceGroup ? { audience, audienceGroup } : null;
}
// Authorization branches are shared by Mongo filters and memory checks. There
// is no administrator/author override. Unknown audience values deny by default.
export function visibleAudienceClauses(membership, organizationId) {
  if (!isActiveMember(membership, organizationId)) return [];
  const clauses = [{ audience: 'organization' }];
  for (const audience of ['cohort', 'team']) {
    const audienceGroup = groupValue(membership[audience]);
    if (audienceGroup) clauses.push({ audience, audienceGroup });
  }
  return clauses;
}
export function canViewPost(post, membership, organizationId) {
  return !!post && String(post.organizationId) === String(organizationId) &&
    visibleAudienceClauses(membership, organizationId).some(clause =>
      Object.entries(clause).every(([key, value]) => post[key] === value));
}
export function mongoPostScope(organizationId, membership, postId) {
  const branches = visibleAudienceClauses(membership, organizationId);
  return { organizationId, ...(postId ? { _id: postId } : {}),
    ...(branches.length ? { $or: branches } : { _id: { $exists: false } }) };
}
