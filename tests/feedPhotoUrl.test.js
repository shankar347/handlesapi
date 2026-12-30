const { feedPhotoUrl } = require('../src/services/cloudinaryService');

describe('feedPhotoUrl', () => {
  test('adds a JPEG transform so Android can decode quickly', () => {
    const out = feedPhotoUrl(
      'https://res.cloudinary.com/demo/image/upload/v1/handles/users/a/photo.jpg',
    );
    expect(out).toContain('/image/upload/f_jpg,q_auto:good,w_1080,c_limit,fl_progressive/');
  });

  test('leaves already-transformed URLs alone', () => {
    const src =
      'https://res.cloudinary.com/demo/image/upload/f_jpg,w_800/v1/handles/users/a/photo.jpg';
    expect(feedPhotoUrl(src)).toBe(src);
  });

  test('does not rewrite video URLs', () => {
    const src = 'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4';
    expect(feedPhotoUrl(src)).toBe(src);
  });
});
