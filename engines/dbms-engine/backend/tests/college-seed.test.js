import test from 'node:test';
import assert from 'node:assert/strict';
import { College } from '../models/index.js';
import { loadOfficialColleges, validateOfficialColleges } from '../seeds/colleges.seed.js';

const dataset = await loadOfficialColleges();
const college = code => dataset.colleges.find(value => value.collegeCode === code);

test('official catalogue validates all 229 institutions and 241 source listings offline', async () => {
  assert.deepEqual(await validateOfficialColleges(dataset), {
    colleges: 229, listings: 241, academicYear: 2026,
    listingCounts: { A: 25, B: 8, C: 153, D: 17, M: 1, O: 31, P: 2, Z: 4 },
  });
  assert.equal(College.db.readyState, 0);
  assert.equal(dataset.source.notificationDate, '2026-06-29');
  assert.equal(dataset.source.sha256, 'e0067aeb8e81711b6caa8dcef5f4c5a5f13d773ddff2aee34e4c6485810087d8');
});

test('every summary annexure serial is represented including the visually recovered header', () => {
  for (const [annexure, count] of Object.entries({ A: 25, B: 8, C: 153, D: 17, M: 1, O: 30, P: 2, Z: 4 })) {
    const serials = new Set(dataset.colleges.flatMap(value => value.matrixListings).filter(value => value.annexure === annexure).map(value => value.serialNumber));
    assert.deepEqual([...serials].sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i + 1));
  }
  assert.match(college('KA2026_C_140').name, /Taralabalu Jagadguru/);
  assert.equal(college('KA2026_C_140').matrixListings[0].pdfPage, 91);
});

test('aided and higher-fee listings retain one college identity', () => {
  const aided = dataset.colleges.filter(value => value.type === 'AIDED');
  assert.equal(aided.length, 8);
  for (const value of aided) assert.deepEqual(value.matrixListings.map(listing => listing.annexure), ['B', 'C']);
  const higherFee = dataset.colleges.filter(value => value.matrixListings.some(listing => listing.annexure === 'Z'));
  assert.equal(higherFee.length, 4);
  for (const value of higherFee) assert.deepEqual(value.matrixListings.map(listing => listing.annexure), ['A', 'Z']);
  assert.equal(college('KA2026_B_001').name, 'B M S College of Engineering, Basavanagudi, Bangalore');
  assert.deepEqual(college('KA2026_A_001').matrixListings.map(value => value.pdfPage), [3, 129]);
});

test('repeated RV University serial identifies two separate campuses', () => {
  const campuses = ['KA2026_O_021_1', 'KA2026_O_021_2'].map(college);
  assert.deepEqual(campuses.map(value => value.location), ['Nanjanagudu', 'Bangalore']);
  for (const value of campuses) {
    assert.equal(value.name, 'RV University');
    assert.equal(value.institutionKind, 'UNIVERSITY_CAMPUS');
    assert.equal(value.matrixListings[0].serialNumber, 21);
    assert.equal(value.matrixListings[0].pdfPage, 122);
  }
});

test('source classifications preserve minority, women-only and public-university distinctions', () => {
  assert.equal(dataset.colleges.filter(value => value.minorityInstitution).length, 17);
  assert.deepEqual(dataset.colleges.filter(value => value.womenOnly).map(value => value.collegeCode), ['KA2026_C_056', 'KA2026_D_007', 'KA2026_O_024']);
  assert.equal(college('KA2026_M_001').type, 'GOVERNMENT');
  assert.equal(college('KA2026_O_023').type, 'GOVERNMENT');
  assert.equal(college('KA2026_M_001').autonomous, true);
  assert.equal(college('KA2026_C_001').autonomous, undefined);
});

test('blank printed addresses are omitted and no unverified capacities are embedded', () => {
  assert.deepEqual(dataset.colleges.filter(value => !value.address).map(value => value.collegeCode), ['KA2026_C_025', 'KA2026_C_134']);
  for (const value of dataset.colleges) {
    assert.equal(value.totalSeats, undefined);
    assert.equal(value.availableSeats, undefined);
    assert.equal(value.website, undefined);
    assert.ok(value.matrixListings.every(listing => listing.pdfPage >= 3 && listing.pdfPage <= 130));
  }
});

for (const [name, mutate] of [
  ['missing institution', data => data.colleges.pop()],
  ['duplicate college code', data => { data.colleges[1].collegeCode = data.colleges[0].collegeCode; }],
  ['duplicate source identity', data => { data.colleges[1].matrixListings[0].entryId = data.colleges[0].matrixListings[0].entryId; }],
  ['wrong academic year', data => { data.colleges[0].matrixListings[0].academicYear = 2025; }],
  ['wrong source', data => { data.colleges[0].matrixListings[0].sourceId = 'OTHER'; }],
  ['nonexistent source page', data => { data.colleges[0].matrixListings[0].pdfPage = 435; }],
]) {
  test(`catalogue rejects ${name}`, async () => {
    const changed = structuredClone(dataset);
    mutate(changed);
    await assert.rejects(validateOfficialColleges(changed), error => error.code === 'INVALID_COLLEGE_SEED');
  });
}

test('college schema rejects repeated listings, invalid pages, annexures and institution kinds', async () => {
  const base = structuredClone(dataset.colleges[0]);
  for (const changes of [
    { matrixListings: [base.matrixListings[0], base.matrixListings[0]] },
    { matrixListings: [{ ...base.matrixListings[0], pdfPage: 0 }] },
    { matrixListings: [{ ...base.matrixListings[0], serialNumber: 1.5 }] },
    { matrixListings: [{ ...base.matrixListings[0], annexure: 'FAKE' }] },
    { institutionKind: 'FAKE' },
    { address: '' },
  ]) await assert.rejects(new College({ ...base, ...changes }).validate(), { name: 'ValidationError' });
});
