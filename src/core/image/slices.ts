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
    if (performance.now() >= end) await nextSlice();
  }
}

// To be called now and then by what is not made of steps. If the slice is not over it goes on at once.
export async function nextSlice(): Promise<void> {
  if (performance.now() < end) return;
  await new Promise((resume) => setTimeout(resume));
  end = performance.now() + SLICE;
}
