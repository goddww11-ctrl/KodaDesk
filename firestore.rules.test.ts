/**
 * Phase 0 Security Rules Verification Spec for KodaDesk
 * Verifies all 12 Dirty Dozen adversarial payloads against Firestore rules invariants.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated project read',
    path: '/projects/proj_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email write attempt',
    path: '/projects/proj_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'user_a', key: 'KOD', name: 'Test' },
  },
  {
    id: 3,
    name: 'Cross-tenant task read',
    path: '/projects/proj_a/tasks/task_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Owner spoofing on project create',
    path: '/projects/proj_b',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'user_a', key: 'SPOOF', name: 'Hijack' },
  },
  {
    id: 5,
    name: 'Shadow field injection on task create',
    path: '/projects/proj_a/tasks/task_shadow',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { isAdminApproved: true, title: 'Shadow Task' },
  },
  {
    id: 6,
    name: 'Orphaned task create on missing project',
    path: '/projects/nonexistent/tasks/task_orphan',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { projectId: 'nonexistent', ownerId: 'user_a', title: 'Orphan' },
  },
  {
    id: 7,
    name: 'Path-body projectId mismatch',
    path: '/projects/proj_a/tasks/task_mismatch',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { projectId: 'proj_other', ownerId: 'user_a', title: 'Mismatch' },
  },
  {
    id: 8,
    name: 'Client timestamp forgery on create',
    path: '/projects/proj_a',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'user_a', createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 9,
    name: 'Immutable ownerId tampering on update',
    path: '/projects/proj_a/tasks/task_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'user_b' },
  },
  {
    id: 10,
    name: 'ID poisoning with invalid characters',
    path: '/projects/bad$id!with*symbols',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Array exhaustion (> 10 tags)',
    path: '/projects/proj_a/tasks/task_tags',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { tags: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'] },
  },
  {
    id: 12,
    name: 'Terminal state mutation on completed OpenCode session',
    path: '/projects/proj_a/opencodeSessions/sess_done',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'running' },
  },
];
