import type { PageSpot, PageView } from '@cuecast/core';

/** This page's window as it sees itself, for working out where a recorded screen lies. */
export function pageView(): PageView {
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    screenX: window.screenX,
    screenY: window.screenY,
    screen: window.screen,
  };
}

let spot: PageSpot['circle'] | null = null;

/** Where the page shows your camera before recording, so the recording draws it the same size. */
export function rememberCameraSpot(circle: PageSpot['circle'] | null): void {
  spot = circle;
}

export function cameraSpot(): PageSpot | null {
  return spot ? { circle: spot, view: pageView() } : null;
}
