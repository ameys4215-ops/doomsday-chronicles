import * as THREE from 'three';
import {
  FilesetResolver,
  FaceLandmarker,
  HandLandmarker,
  ImageSegmenter,
} from '@mediapipe/tasks-vision';

const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.task';

export interface FaceTrackingState {
  detected: boolean;
  leftPupil: THREE.Vector3;
  rightPupil: THREE.Vector3;
  leftTemple: THREE.Vector3;
  rightTemple: THREE.Vector3;
  leftCheek: THREE.Vector3;
  rightCheek: THREE.Vector3;
  scale: number;
  quaternion: THREE.Quaternion;
  overdrive: boolean;
  rawLandmarks: Array<{ x: number; y: number; z?: number }> | null;
}

export interface HandTrackingState {
  active: boolean;
  gesture: 'open_palm' | 'closed_fist' | 'pinch' | 'none';
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  fingerPoints: THREE.Vector3[];
  pinchPosition: THREE.Vector3;
  palmRoll: number;
}

export interface SegmentationFrame {
  data: Float32Array;
  width: number;
  height: number;
}

export function mapCoverPoint(
  normX: number,
  normY: number,
  normZ: number,
  videoAspect: number,
  viewAspect: number,
  spanX: number,
  spanY: number,
  zOffset = 0
): THREE.Vector3 {
  const mirrorX = 1 - normX;
  let worldX: number;
  let worldY: number;

  if (viewAspect > videoAspect) {
    const scaleY = viewAspect / videoAspect;
    worldX = (mirrorX - 0.5) * spanX;
    worldY = (0.5 - normY) * spanY * scaleY;
  } else {
    const scaleX = videoAspect / viewAspect;
    worldX = (mirrorX - 0.5) * spanX * scaleX;
    worldY = (0.5 - normY) * spanY;
  }

  return new THREE.Vector3(worldX, worldY, zOffset - normZ * 0.8);
}

export class VisionTracker {
  private faceLandmarker: FaceLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private imageSegmenter: ImageSegmenter | null = null;
  private ready = false;
  private loadingPromise: Promise<void> | null = null;

  public async init(): Promise<void> {
    if (this.ready) return;
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
      const [face, hand, seg] = await Promise.all([
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        }),
        HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: HAND_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        }),
        ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SEGMENTER_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }).catch(() => null),
      ]);
      this.faceLandmarker = face;
      this.handLandmarker = hand;
      this.imageSegmenter = seg;
      this.ready = true;
    })();

    return this.loadingPromise;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public detect(
    video: HTMLVideoElement,
    timestampMs: number,
    spanX: number,
    spanY: number,
    viewAspect: number,
    runSegmentation = false
  ): {
    face: FaceTrackingState;
    hands: [HandTrackingState, HandTrackingState];
    segmentation: SegmentationFrame | null;
  } {
    const emptyFace: FaceTrackingState = {
      detected: false,
      leftPupil: new THREE.Vector3(-0.35, 0.25, 0),
      rightPupil: new THREE.Vector3(0.35, 0.25, 0),
      leftTemple: new THREE.Vector3(-0.65, 0.35, 0),
      rightTemple: new THREE.Vector3(0.65, 0.35, 0),
      leftCheek: new THREE.Vector3(-0.72, -0.05, 0),
      rightCheek: new THREE.Vector3(0.72, -0.05, 0),
      scale: 1,
      quaternion: new THREE.Quaternion(),
      overdrive: false,
      rawLandmarks: null,
    };
    const emptyHand = (): HandTrackingState => ({
      active: false,
      gesture: 'none',
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      fingerPoints: [],
      pinchPosition: new THREE.Vector3(),
      palmRoll: 0,
    });

    if (!this.ready || video.readyState < 2) {
      return { face: emptyFace, hands: [emptyHand(), emptyHand()], segmentation: null };
    }

    const videoAspect =
      video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;

    // 1. FaceLandmarker inference
    const faceResult = this.faceLandmarker?.detectForVideo(video, timestampMs);
    const face = { ...emptyFace };

    if (faceResult?.faceLandmarks && faceResult.faceLandmarks.length > 0) {
      const lm = faceResult.faceLandmarks[0];
      face.detected = true;
      face.rawLandmarks = lm;

      const irisA = lm[468] || lm[159];
      const irisB = lm[473] || lm[386];
      const templeA = lm[127] || lm[21];
      const templeB = lm[356] || lm[251];
      const cheekA = lm[234] || lm[116];
      const cheekB = lm[454] || lm[345];

      const mappedA = mapCoverPoint(irisA.x, irisA.y, irisA.z || 0, videoAspect, viewAspect, spanX, spanY, 0.15);
      const mappedB = mapCoverPoint(irisB.x, irisB.y, irisB.z || 0, videoAspect, viewAspect, spanX, spanY, 0.15);

      if (mappedA.x < mappedB.x) {
        face.leftPupil.copy(mappedA);
        face.rightPupil.copy(mappedB);
      } else {
        face.leftPupil.copy(mappedB);
        face.rightPupil.copy(mappedA);
      }

      const tA = mapCoverPoint(templeA.x, templeA.y, templeA.z || 0, videoAspect, viewAspect, spanX, spanY, 0.08);
      const tB = mapCoverPoint(templeB.x, templeB.y, templeB.z || 0, videoAspect, viewAspect, spanX, spanY, 0.08);
      if (tA.x < tB.x) {
        face.leftTemple.copy(tA);
        face.rightTemple.copy(tB);
      } else {
        face.leftTemple.copy(tB);
        face.rightTemple.copy(tA);
      }

      const cA = mapCoverPoint(cheekA.x, cheekA.y, cheekA.z || 0, videoAspect, viewAspect, spanX, spanY, 0.1);
      const cB = mapCoverPoint(cheekB.x, cheekB.y, cheekB.z || 0, videoAspect, viewAspect, spanX, spanY, 0.1);
      if (cA.x < cB.x) {
        face.leftCheek.copy(cA);
        face.rightCheek.copy(cB);
      } else {
        face.leftCheek.copy(cB);
        face.rightCheek.copy(cA);
      }

      const eyeSpan = face.leftPupil.distanceTo(face.rightPupil);
      face.scale = THREE.MathUtils.clamp(eyeSpan * 1.45, 0.45, 2.2);

      if (faceResult.facialTransformationMatrixes && faceResult.facialTransformationMatrixes.length > 0) {
        const matData = faceResult.facialTransformationMatrixes[0].data;
        const m = new THREE.Matrix4().fromArray(matData);
        const rot = new THREE.Euler().setFromRotationMatrix(m, 'YXZ');
        face.quaternion.setFromEuler(new THREE.Euler(rot.x, -rot.y, -rot.z, 'YXZ'));
      }

      if (faceResult.faceBlendshapes && faceResult.faceBlendshapes.length > 0) {
        const cats = faceResult.faceBlendshapes[0].categories;
        let jawOpen = 0;
        let browDownLeft = 0;
        for (let i = 0; i < cats.length; i += 1) {
          if (cats[i].categoryName === 'jawOpen') jawOpen = cats[i].score;
          else if (cats[i].categoryName === 'browDownLeft') browDownLeft = cats[i].score;
        }
        face.overdrive = jawOpen > 0.35 || browDownLeft > 0.45;
      }
    }

    // 2. HandLandmarker inference (up to 2 hands + Pinch detection)
    const handResult = this.handLandmarker?.detectForVideo(video, timestampMs);
    const hands: [HandTrackingState, HandTrackingState] = [emptyHand(), emptyHand()];

    if (handResult?.landmarks) {
      const count = Math.min(2, handResult.landmarks.length);
      for (let h = 0; h < count; h += 1) {
        const lms = handResult.landmarks[h];
        const wrist = lms[0];
        const thumbTip = lms[4];
        const indexMcp = lms[5];
        const indexTip = lms[8];
        const middleMcp = lms[9];
        const pinkyMcp = lms[17];

        const palmX = (wrist.x + middleMcp.x) * 0.5;
        const palmY = (wrist.y + middleMcp.y) * 0.5;
        const palmPos = mapCoverPoint(
          palmX,
          palmY,
          middleMcp.z || 0,
          videoAspect,
          viewAspect,
          spanX,
          spanY,
          0.45
        );

        const palmSize = Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y) || 0.1;
        const pinchDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
        const isPinch = pinchDist < palmSize * 0.38;

        const tipIndices = [4, 8, 12, 16, 20];
        const fingerPoints: THREE.Vector3[] = [];
        let extendedCount = 0;

        for (let t = 0; t < tipIndices.length; t += 1) {
          const tip = lms[tipIndices[t]];
          if (t > 0) {
            const dist = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
            if (dist > palmSize * 1.48) extendedCount += 1;
          }
          fingerPoints.push(
            mapCoverPoint(tip.x, tip.y, tip.z || 0, videoAspect, viewAspect, spanX, spanY, 0.48)
          );
        }

        let gesture: 'open_palm' | 'closed_fist' | 'pinch' = 'closed_fist';
        if (isPinch && extendedCount >= 1) {
          gesture = 'pinch';
        } else if (extendedCount >= 3) {
          gesture = 'open_palm';
        }

        const pinchPos = mapCoverPoint(
          (thumbTip.x + indexTip.x) * 0.5,
          (thumbTip.y + indexTip.y) * 0.5,
          thumbTip.z || 0,
          videoAspect,
          viewAspect,
          spanX,
          spanY,
          0.48
        );

        const pWrist = new THREE.Vector3(1 - wrist.x, -wrist.y, -wrist.z);
        const pIndex = new THREE.Vector3(1 - indexMcp.x, -indexMcp.y, -indexMcp.z);
        const pPinky = new THREE.Vector3(1 - pinkyMcp.x, -pinkyMcp.y, -pinkyMcp.z);

        const v1 = new THREE.Vector3().subVectors(pIndex, pWrist).normalize();
        const v2 = new THREE.Vector3().subVectors(pPinky, pWrist).normalize();
        const normal = new THREE.Vector3().crossVectors(v1, v2).normalize();
        if (normal.z < 0) normal.negate();

        const quat = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          normal
        );
        const palmRoll = Math.atan2(indexMcp.y - pinkyMcp.y, indexMcp.x - pinkyMcp.x);

        hands[h] = {
          active: true,
          gesture,
          position: palmPos,
          quaternion: quat,
          fingerPoints,
          pinchPosition: pinchPos,
          palmRoll,
        };
      }
    }

    // 3. Optional Selfie Segmentation (for Battleworld background swap)
    let segmentation: SegmentationFrame | null = null;
    if (runSegmentation && this.imageSegmenter) {
      const segResult = this.imageSegmenter.segmentForVideo(video, timestampMs);
      if (segResult?.confidenceMasks && segResult.confidenceMasks.length > 0) {
        const mask = segResult.confidenceMasks[0];
        const arr = mask.getAsFloat32Array();
        segmentation = {
          data: new Float32Array(arr),
          width: mask.width,
          height: mask.height,
        };
      }
      segResult?.close();
    }

    return { face, hands, segmentation };
  }

  public dispose(): void {
    this.faceLandmarker?.close();
    this.handLandmarker?.close();
    this.imageSegmenter?.close();
    this.faceLandmarker = null;
    this.handLandmarker = null;
    this.imageSegmenter = null;
    this.ready = false;
  }
}
