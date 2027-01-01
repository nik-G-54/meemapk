// Entirely fictional data. No actual BDCOE members, events or private media.
import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';

export const DEMO_PASSWORD = 'MeemDemo2027!';
export const IDS = {
  bdcoe: '100000000000000000000001',
  other: '100000000000000000000002',
  a: '200000000000000000000001',
  b: '200000000000000000000002',
  c: '200000000000000000000003',
  d: '200000000000000000000004',
  inactive: '200000000000000000000005',
  photo: '400000000000000000000001',
  text: '400000000000000000000002',
  event: '400000000000000000000003',
  otherPost: '400000000000000000000004',
};
export async function demoFixtures(password = DEMO_PASSWORD) {
  const passwordHash = await bcrypt.hash(password, 10);
  const orgs = [
    { _id: IDS.bdcoe, name: 'BDCOE · Demo', slug: 'bdcoe-demo', description: 'Fictional technical society workspace for the interview.' },
    { _id: IDS.other, name: 'Studio North · Demo', slug: 'studio-north-demo', description: 'Separate fictional organization for isolation tests.' },
  ];
  const accounts = [
    [IDS.a, 'aarav@meem.example', 'Aarav Sharma'],
    [IDS.b, 'riya@meem.example', 'Riya Verma'],
    [IDS.c, 'dev@meem.example', 'Dev Mehta'],
    [IDS.d, 'outsider@meem.example', 'Sam Kapoor'],
    [IDS.inactive, 'inactive@meem.example', 'Inactive Member'],
  ].map(([_id, email, username]) => ({ _id, email, username, passwordHash }));
  const memberships = [
    [IDS.a, IDS.bdcoe, 'admin', '2028', 'Development', true],
    [IDS.b, IDS.bdcoe, 'member', '2028', 'Design', true],
    [IDS.c, IDS.bdcoe, 'member', '2030', 'Development', true],
    [IDS.d, IDS.other, 'member', '2029', 'Engineering', true],
    [IDS.inactive, IDS.bdcoe, 'member', '2028', 'Design', false],
  ].map(([userId, organizationId, role, cohort, team, active], index) => ({
    _id: '30000000000000000000000' + (index + 1), userId, organizationId, role, cohort, team, active,
  }));
  const image = await readFile(new URL('./assets/workshop.jpg', import.meta.url)).catch(() => null);
  const now = Date.now();
  const posts = [
    { _id: IDS.photo, organizationId: IDS.bdcoe, authorId: IDS.b, caption: 'From the first circuit to the final demo. A little throwback to our weekend build session!', type: image ? 'photo' : 'event', photo: image || undefined, photoType: image ? 'image/jpeg' : '', likes: [IDS.a], createdAt: new Date(now - 1000 * 60 * 45) },
    { _id: IDS.text, organizationId: IDS.bdcoe, authorId: IDS.a, caption: 'Small wins matter. Today our team finally got the prototype running end to end. What did you build this week?', type: 'achievement', likes: [IDS.b, IDS.c], createdAt: new Date(now - 1000 * 60 * 120) },
    { _id: IDS.event, organizationId: IDS.bdcoe, authorId: IDS.c, caption: 'Workshop ideas welcome! Thinking of a beginner-friendly mobile development session next weekend.', type: 'text', likes: [], createdAt: new Date(now - 1000 * 60 * 240) },
    { _id: IDS.otherPost, organizationId: IDS.other, authorId: IDS.d, caption: 'Studio North internal discussion. This must never appear in the BDCOE workspace.', type: 'text', likes: [], createdAt: new Date(now - 2000) },
  ].map(p => ({ audience: 'organization', photoType: '', ...p }));
  const comments = [{ _id: '500000000000000000000001', organizationId: IDS.bdcoe, postId: IDS.photo, authorId: IDS.a, text: 'Great learning session!', createdAt: new Date(now - 900000) }];
  return { orgs, accounts, memberships, posts, comments };
}
