import { FilesetResolver, HandLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface VisionResult {
  maskData: Float32Array | null;
  maskWidth: number;
  maskHeight: number;
  handCount: number;
  parallaxX: number;
  parallaxY: number;
  swipeTriggered: boolean;
}

export class ChronicleVisionPipeline {
  private segmenter: ImageSegmenter | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private maskBuffer: Float32Array | null = null;
  private initPromise: Promise<void> | null = null;
  private ready = false;

  private prevHandX: number | null = null;
  private prevHandTimeMs = 0;
  private lastSwipeMs = -2000;

  public isReady(): boolean {
    return this.ready;
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_URL);
      const [segmenter, handLandmarker] = await Promise.all([
        ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SEGMENTER_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        }),
        HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: HAND_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        }),
      ]);

      this.segmenter = segmenter;
      this.handLandmarker = handLandmarker;
      this.ready = true;
    })();

    return this.initPromise;
  }

  public detect(
    video: HTMLVideoElement,
    timestampMs: number,
    needSegmentation: boolean,
    needHands: boolean
  ): VisionResult {
    let maskData: Float32Array | null = null;
    let maskWidth = 0;
    let maskHeight = 0;
    let handCount = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let swipeTriggered = false;

    if (!this.ready || video.readyState < 2 || video.videoWidth === 0) {
      return { maskData, maskWidth, maskHeight, handCount, parallaxX, parallaxY, swipeTriggered };
    }

    if (needSegmentation && this.segmenter) {
      const seg = this.segmenter.segmentForVideo(video, timestampMs);
      const mask = seg.confidenceMasks?.[0];
      if (mask) {
        maskWidth = mask.width;
        maskHeight = mask.height;
        const raw = mask.getAsFloat32Array();
        if (!this.maskBuffer || this.maskBuffer.length !== raw.length) {
          this.maskBuffer = new Float32Array(raw.length);
        }
        this.maskBuffer.set(raw);
        maskData = this.maskBuffer;
      }
      seg.close();
    }

    if (needHands && this.handLandmarker) {
      const handRes = this.handLandmarker.detectForVideo(video, timestampMs);
      handCount = handRes.landmarks.length;

      if (handCount > 0) {
        const lm9 = handRes.landmarks[0][9];
        const ndcX = (1 - lm9.x) * 2 - 1;
        const ndcY = -(lm9.y * 2 - 1);
        parallaxX = ndcX;
        parallaxY = ndcY;

        const dtSec = (timestampMs - this.prevHandTimeMs) / 1000;
        if (this.prevHandX !== null && dtSec > 0.005 && dtSec < 0.25) {
          const vx = (ndcX - this.prevHandX) / dtSec;
          if (Math.abs(vx) > 1.8 && timestampMs - this.lastSwipeMs > 850) {
            swipeTriggered = true;
            this.lastSwipeMs = timestampMs;
          }
        }
        this.prevHandX = ndcX;
        this.prevHandTimeMs = timestampMs;
      } else {
        this.prevHandX = null;
      }
    }

    return { maskData, maskWidth, maskHeight, handCount, parallaxX, parallaxY, swipeTriggered };
  }

  public dispose(): void {
    this.segmenter?.close();
    this.handLandmarker?.close();
    this.segmenter = null;
    this.handLandmarker = null;
    this.ready = false;
  }
}
