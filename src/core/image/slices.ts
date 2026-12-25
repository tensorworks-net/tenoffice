// Work that may take long is done in steps: at once, or in slices, so that the page can go on in between.
export type Steps<Result> = Generator<void, Result>;

export function atOnce<Result>(steps: Steps<Result>): Result {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

const SLICE = 30; // milliseconds. From 50 on one notices
let end = 0;      // of the slice. All that is going on shares it

export async function inSlices<Result>(steps: Steps<Result>): Promise<Result> {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    if (performance.now() >= end) await pause();
  }
}

async function pause(): Promise<void> {
  await new Promise((resume) => setTimeout(resume));
  end = performance.now() + SLICE;
}
