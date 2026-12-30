const {
  isDiscoverReady,
  candidateMatchesDiscovery,
  genderBucket,
  strictPrefersGender,
} = require('../src/services/matchPreferences');

describe('isDiscoverReady', () => {
  test('needs name, gender, birthday, and a photo', () => {
    expect(
      isDiscoverReady({
        name: 'Asha',
        gender: 'Woman',
        birthday: '1998-01-01',
        photos: ['https://cdn.example/a.jpg'],
      }),
    ).toBe(true);
    expect(isDiscoverReady({ name: 'Asha', gender: 'Woman', birthday: '1998-01-01' })).toBe(false);
    expect(
      isDiscoverReady({
        name: 'Asha',
        gender: 'Woman',
        birthday: '1998-01-01',
        facePhotoUrl: '/uploads/faces/a.jpg',
      }),
    ).toBe(true);
  });
});

describe('candidateMatchesDiscovery', () => {
  const viewer = { gender: 'Man', interestedIn: ['Women'] };
  const woman = {
    name: 'Asha',
    gender: 'Woman',
    interestedIn: ['Men'],
    birthday: new Date('1998-06-01'),
    city: 'Chennai',
  };

  test('matches gender, age, and city filters', () => {
    expect(
      candidateMatchesDiscovery(
        viewer,
        { ageMin: 22, ageMax: 35, city: 'Chennai', gender: 'Everyone' },
        woman,
      ),
    ).toBe(true);
  });

  test('rejects the wrong gender', () => {
    expect(
      candidateMatchesDiscovery(
        viewer,
        { hopingToMeet: ['Men'], ageMin: 18, ageMax: 55 },
        woman,
      ),
    ).toBe(false);
  });

  test('a man seeking women never sees another man', () => {
    expect(genderBucket('Women')).toBe('woman');
    expect(genderBucket('Man')).toBe('man');
    expect(strictPrefersGender(['Women'], 'Man')).toBe(false);
    expect(strictPrefersGender(['Women'], 'Woman')).toBe(true);
    expect(
      candidateMatchesDiscovery(
        { gender: 'Man', interestedIn: ['Women'] },
        { gender: 'preferred' },
        {
          name: 'Kannan',
          gender: 'Man',
          interestedIn: ['Women'],
          birthday: new Date('1990-01-01'),
          city: 'Chennai',
        },
        { requireMutual: false },
      ),
    ).toBe(false);
  });

  test('rejects outside the age range', () => {
    expect(
      candidateMatchesDiscovery(viewer, { ageMin: 40, ageMax: 50 }, woman),
    ).toBe(false);
  });

  test('rejects over the distance cap when km is provided', () => {
    expect(
      candidateMatchesDiscovery(
        viewer,
        { ageMin: 18, ageMax: 40, distanceKm: 10 },
        woman,
        { kmBetween: 80 },
      ),
    ).toBe(false);
    expect(
      candidateMatchesDiscovery(
        viewer,
        { ageMin: 18, ageMax: 40, distanceKm: 100 },
        woman,
        { kmBetween: 80 },
      ),
    ).toBe(true);
  });
});
