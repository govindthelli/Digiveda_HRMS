export type FaceMatchResult = {
  provider: 'stub';
  compared: false;
  note: string;
};

/** No face library is connected. HR still accepts or rejects the selfie. */
export function compareSelfie(): FaceMatchResult {
  return {
    provider: 'stub',
    compared: false,
    note: 'No face library is connected, so this is a manual decision.',
  };
}
