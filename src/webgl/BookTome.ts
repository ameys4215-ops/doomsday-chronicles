import * as THREE from 'three';
import {
  HOLOGRAM_FRAG,
  HOLOGRAM_VERT,
  PAGE_CURL_FRAG,
  PAGE_CURL_VERT,
  PROJECTOR_BEAM_FRAG,
  PROJECTOR_BEAM_VERT,
} from './shaders';

export const CLONE_W = 320;
export const CLONE_H = 320;
export const MAX_CLONES = 5;

const PAGE_W = 2.35;
const PAGE_H = 3.1;

export interface CapturedClone {
  id: number;
  frames: Uint8Array[];
  createdAt: number;
}

export class BookTome {
  public readonly group: THREE.Group;

  private frontCoverPivot: THREE.Group;
  private backCoverPivot: THREE.Group;
  private claspMesh: THREE.Mesh;

  private leftBlock: THREE.Mesh;
  private rightBlock: THREE.Mesh;
  private leftPage: THREE.Mesh;
  private rightPage: THREE.Mesh;
  private closedPageBlock: THREE.Mesh;
  private spineProjectorRing: THREE.Mesh;
  private projectorBeamMesh: THREE.Mesh;
  private projectorBeamMat: THREE.ShaderMaterial;
  private frontCoverMat: THREE.MeshPhysicalMaterial;

  private leftPageMat: THREE.MeshStandardMaterial;
  private rightPageMat: THREE.MeshStandardMaterial;

  private curlMesh: THREE.Mesh;
  private curlMat: THREE.ShaderMaterial;
  private turnActive = false;
  private turnProgress = 0;

  private hologramMeshes: THREE.Mesh[] = [];
  private hologramMats: THREE.ShaderMaterial[] = [];
  private hologramTextures: THREE.DataTexture[] = [];

  private motePoints: THREE.Points;
  private motePositions: Float32Array;

  private cachedPageTextures = new Map<string, THREE.CanvasTexture>();
  private currentDisplayedPage = -1;

  constructor() {
    this.group = new THREE.Group();
    // Tilt tome at ~20-24 deg elevation so upright 3x holograms span ~65% viewport height
    this.group.rotation.x = -1.08;

    const titaniumMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      metalness: 0.88,
      roughness: 0.24,
    });
    const spineMat = new THREE.MeshStandardMaterial({
      color: '#0b1411',
      metalness: 0.5,
      roughness: 0.45,
    });
    const pageEdgeMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.85,
      metalness: 0.05,
    });

    // Spine
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.18, PAGE_H + 0.14, 0.28), spineMat);
    spine.position.set(0, 0, -0.14);
    this.group.add(spine);

    // Stacked paper page blocks (left & right for open book, single thick block when closed)
    this.rightBlock = new THREE.Mesh(
      new THREE.BoxGeometry(PAGE_W - 0.04, PAGE_H - 0.04, 0.14),
      pageEdgeMat
    );
    this.rightBlock.position.set(PAGE_W * 0.5, 0, -0.075);
    this.group.add(this.rightBlock);

    this.leftBlock = new THREE.Mesh(
      new THREE.BoxGeometry(PAGE_W - 0.04, PAGE_H - 0.04, 0.14),
      pageEdgeMat
    );
    this.leftBlock.position.set(-PAGE_W * 0.5, 0, -0.075);
    this.group.add(this.leftBlock);

    this.closedPageBlock = new THREE.Mesh(
      new THREE.BoxGeometry(PAGE_W - 0.04, PAGE_H - 0.04, 0.18),
      pageEdgeMat
    );
    this.closedPageBlock.position.set(PAGE_W * 0.5, 0, -0.075);
    this.group.add(this.closedPageBlock);

    // Open Spread Left & Right Page Surfaces (matte dark paper: roughness 0.85, metalness 0.05)
    this.leftPageMat = new THREE.MeshStandardMaterial({
      map: this.getSpreadTexture('left', 1),
      roughness: 0.85,
      metalness: 0.05,
    });
    this.leftPage = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W, PAGE_H), this.leftPageMat);
    this.leftPage.position.set(-PAGE_W * 0.5, 0, 0.002);
    this.group.add(this.leftPage);

    this.rightPageMat = new THREE.MeshStandardMaterial({
      map: this.getSpreadTexture('right', 1),
      roughness: 0.85,
      metalness: 0.05,
    });
    this.rightPage = new THREE.Mesh(new THREE.PlaneGeometry(PAGE_W, PAGE_H), this.rightPageMat);
    this.rightPage.position.set(PAGE_W * 0.5, 0, 0.002);
    this.group.add(this.rightPage);

    // Glowing emerald projector rune ring centered directly over the spine (x = 0, z = 0)
    this.spineProjectorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.82, 48),
      new THREE.MeshBasicMaterial({
        color: '#10B981',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.spineProjectorRing.position.set(0, 0, 0.012);
    this.group.add(this.spineProjectorRing);

    // Translucent, upward-flaring emerald-and-gold volumetric light beam cone
    const beamGeo = new THREE.CylinderGeometry(1.65, 0.58, 3.8, 40, 1, true);
    beamGeo.translate(0, 1.9, 0); // Base at 0, top at +3.8
    beamGeo.rotateX(Math.PI * 0.5); // Align +Y along +Z (upward off the open spine)
    this.projectorBeamMat = new THREE.ShaderMaterial({
      vertexShader: PROJECTOR_BEAM_VERT,
      fragmentShader: PROJECTOR_BEAM_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0.12 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.projectorBeamMesh = new THREE.Mesh(beamGeo, this.projectorBeamMat);
    this.projectorBeamMesh.position.set(0, 0, 0.02);
    this.projectorBeamMesh.visible = false;
    this.group.add(this.projectorBeamMesh);

    // Front Cover Pivot (hinged at spine x = 0)
    this.frontCoverPivot = new THREE.Group();
    this.frontCoverPivot.position.set(0, 0, 0.02);

    const frontCoverTex = this.createEmbossedLeatherFallback();
    this.frontCoverMat = new THREE.MeshPhysicalMaterial({
      map: frontCoverTex,
      bumpMap: frontCoverTex,
      bumpScale: 0.035,
      metalness: 0.65,
      roughness: 0.32,
      clearcoat: 0.4,
    });
    // Load photorealistic /book-cover.png via THREE.TextureLoader for both Front & Back Covers
    new THREE.TextureLoader().load(
      '/book-cover.png',
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        this.frontCoverMat.map = tex;
        this.frontCoverMat.bumpMap = tex;
        this.frontCoverMat.needsUpdate = true;
        backCoverMat.map = tex;
        backCoverMat.bumpMap = tex;
        backCoverMat.needsUpdate = true;
      },
      undefined,
      () => {
        // Keep clean dark embossed leather fallback if file is missing
      }
    );
    const insideCoverMat = new THREE.MeshStandardMaterial({
      map: this.getSpreadTexture('left', 1),
      roughness: 0.85,
      metalness: 0.05,
    });
    const frontBoard = new THREE.Mesh(
      new THREE.BoxGeometry(PAGE_W + 0.08, PAGE_H + 0.14, 0.06),
      [spineMat, spineMat, spineMat, spineMat, this.frontCoverMat, insideCoverMat]
    );
    frontBoard.position.set((PAGE_W + 0.08) * 0.5, 0, 0.03);
    this.frontCoverPivot.add(frontBoard);

    // Brushed titanium corner plates on front cover
    for (const cy of [-1, 1]) {
      const corner = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.08), titaniumMat);
      corner.position.set(PAGE_W - 0.04, cy * (PAGE_H * 0.5 - 0.05), 0.03);
      this.frontCoverPivot.add(corner);
    }
    this.group.add(this.frontCoverPivot);

    // Back Cover Pivot (hinged at spine x = 0, sits under right side when open, swings over left when sealed)
    this.backCoverPivot = new THREE.Group();
    this.backCoverPivot.position.set(0, 0, -0.16);
    const backTex = this.createBackCoverTexture();
    const backCoverMat = new THREE.MeshPhysicalMaterial({
      map: backTex,
      bumpMap: backTex,
      bumpScale: 0.032,
      metalness: 0.65,
      roughness: 0.32,
      clearcoat: 0.4,
    });
    // Face 5 (-Z) faces UP when backCoverPivot rotates by -Math.PI to close over the left stack
    const backBoard = new THREE.Mesh(
      new THREE.BoxGeometry(PAGE_W + 0.08, PAGE_H + 0.14, 0.06),
      [spineMat, spineMat, spineMat, spineMat, spineMat, backCoverMat]
    );
    backBoard.position.set((PAGE_W + 0.08) * 0.5, 0, 0);
    this.backCoverPivot.add(backBoard);

    // Metallic clasp on outer edge of back cover
    this.claspMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.44, 0.18), titaniumMat);
    this.claspMesh.position.set(PAGE_W + 0.08, 0, 0.08);
    this.backCoverPivot.add(this.claspMesh);
    this.group.add(this.backCoverPivot);

    // Real 3D Vertex-Bending Turning Page (32x32 segments)
    const curlGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, 32, 32);
    curlGeo.translate(PAGE_W * 0.5, 0, 0); // x runs [0 .. PAGE_W] from spine
    this.curlMat = new THREE.ShaderMaterial({
      vertexShader: PAGE_CURL_VERT,
      fragmentShader: PAGE_CURL_FRAG,
      uniforms: {
        uTurnProgress: { value: 0 },
        uPageWidth: { value: PAGE_W },
        uFrontTex: { value: this.getSpreadTexture('right', 1) },
        uBackTex: { value: this.getSpreadTexture('left', 2) },
      },
      side: THREE.DoubleSide,
    });
    this.curlMesh = new THREE.Mesh(curlGeo, this.curlMat);
    this.curlMesh.position.set(0, 0, 0.015);
    this.curlMesh.visible = false;
    this.group.add(this.curlMesh);

    // 5 Upright 3D Volumetric Hologram Planes (1:1 aspect so phone portrait never over-crops)
    const holoW = 3.55;
    const holoH = 3.55;
    const holoGeo = new THREE.PlaneGeometry(holoW, holoH);
    for (let i = 0; i < MAX_CLONES; i++) {
      const buf = new Uint8Array(CLONE_W * CLONE_H * 4);
      const tex = new THREE.DataTexture(
        buf,
        CLONE_W,
        CLONE_H,
        THREE.RGBAFormat,
        THREE.UnsignedByteType
      );
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;

      const mat = new THREE.ShaderMaterial({
        vertexShader: HOLOGRAM_VERT,
        fragmentShader: HOLOGRAM_FRAG,
        uniforms: {
          uCloneTex: { value: tex },
          uCloneTexel: { value: new THREE.Vector2(1 / CLONE_W, 1 / CLONE_H) },
          uTime: { value: 0 },
          uOpacity: { value: 0.9 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(holoGeo, mat);
      // Stand upright at 90 degrees off the XY page (+Y becomes +Z)
      mesh.rotation.x = Math.PI * 0.5;
      mesh.position.set(0, 0, holoH * 0.5 + 0.02);
      mesh.renderOrder = 20;
      mesh.visible = false;
      this.group.add(mesh);

      this.hologramTextures.push(tex);
      this.hologramMats.push(mat);
      this.hologramMeshes.push(mesh);
    }

    // Tiny upward-drifting emerald light sparks rising from the central spine projector ring
    const moteCount = 96;
    this.motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.18 + Math.random() * 0.72;
      this.motePositions[i * 3] = Math.cos(a) * r;
      this.motePositions[i * 3 + 1] = Math.sin(a) * r;
      this.motePositions[i * 3 + 2] = Math.random() * 3.2;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(this.motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: '#10B981',
      size: 0.045,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motePoints = new THREE.Points(moteGeo, moteMat);
    this.motePoints.visible = false;
    this.group.add(this.motePoints);

    this.preloadComicPages();
  }

  private preloadComicPages(): void {
    const pageFiles: Array<[number, string[]]> = [
      [1, ['/page-1.png', '/page-strange.png']],
      [2, ['/page-2.png', '/page-scarlet.png']],
      [3, ['/page-3.png', '/page-hulk.png']],
      [4, ['/page-4.png', '/page-villains.png']],
      [5, ['/page-5.png', '/page-doom-war.png']],
      [6, ['/page-6.png', '/page-finale.png']],
    ];

    for (const [pageNum, urls] of pageFiles) {
      const tryLoad = (idx: number) => {
        if (idx >= urls.length) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (pageNum === 6) {
            // Page 6 Finale: full double-page comic art across BOTH Left & Right pages
            for (const side of ['left', 'right'] as const) {
              const tex = this.getSpreadTexture(side, pageNum);
              const canvas = tex.image as HTMLCanvasElement;
              const ctx = canvas.getContext('2d');
              if (!ctx) continue;
              ctx.save();
              const sx = side === 'left' ? 0 : img.width * 0.5;
              ctx.drawImage(img, sx, 0, img.width * 0.5, img.height, 26, 108, 716, 890);
              ctx.restore();
              tex.needsUpdate = true;
            }
          } else {
            // Pages 1-5: realistic character image ONLY on the LEFT page (Right page stays Doctor Doom Mandala)
            const tex = this.getSpreadTexture('left', pageNum);
            const canvas = tex.image as HTMLCanvasElement;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.save();
            ctx.drawImage(img, 0, 0, img.width, img.height, 26, 108, 716, 890);
            ctx.restore();
            tex.needsUpdate = true;
          }
        };
        img.onerror = () => tryLoad(idx + 1);
        img.src = urls[idx];
      };
      tryLoad(0);
    }
  }

  private createBackCoverTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 1024;
    const ctx = c.getContext('2d')!;

    const bg = ctx.createRadialGradient(384, 512, 40, 384, 512, 660);
    bg.addColorStop(0, '#0f2b20');
    bg.addColorStop(0.6, '#07140f');
    bg.addColorStop(1, '#030705');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 768, 1024);

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 6;
    ctx.strokeRect(32, 32, 704, 960);
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 48, 672, 928);

    ctx.save();
    ctx.translate(384, 480);
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 180, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 145, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 28px ui-monospace, monospace';
    ctx.fillText("MARVEL COLLECTOR'S EDITION", 384, 155);
    ctx.fillStyle = '#10B981';
    ctx.font = '900 44px Impact, sans-serif';
    ctx.fillText('CHRONICLES SEALED', 384, 780);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 20px ui-monospace, monospace';
    ctx.fillText('LATVERIAN ARCHIVE // ISSUE #01', 384, 835);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createEmbossedLeatherFallback(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 1024;
    const ctx = c.getContext('2d')!;

    const bg = ctx.createRadialGradient(384, 512, 40, 384, 512, 660);
    bg.addColorStop(0, '#0f2d21');
    bg.addColorStop(0.6, '#081711');
    bg.addColorStop(1, '#030806');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 768, 1024);

    // Subtle embossed leather grain
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    for (let i = 0; i < 2000; i++) {
      ctx.fillRect(Math.random() * 768, Math.random() * 1024, 2, 2);
    }

    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 5;
    ctx.strokeRect(34, 34, 700, 956);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect(50, 50, 668, 924);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 28px ui-monospace, monospace';
    ctx.fillText('AVENGERS:', 384, 155);
    ctx.font = '900 92px Impact, "Arial Black", sans-serif';
    ctx.fillText('DOOMSDAY', 384, 250);
    ctx.fillStyle = '#10B981';
    ctx.font = 'bold 22px ui-monospace, monospace';
    ctx.fillText('ISSUE #01', 384, 920);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createInsideCoverEndpaper(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 1024;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0d1512';
    ctx.fillRect(0, 0, 768, 1024);

    // Dark emerald comic endpaper grid & sigil
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.25)';
    ctx.lineWidth = 3;
    ctx.strokeRect(28, 28, 712, 968);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
    ctx.beginPath();
    ctx.arc(384, 512, 220, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#10B981';
    ctx.font = 'bold 26px ui-monospace, monospace';
    ctx.fillText('LATVERIAN ARCHIVES // ISSUE #01', 384, 96);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private getSpreadTexture(side: 'left' | 'right', pageNum: number): THREE.CanvasTexture {
    const key = `${side}-${pageNum}`;
    const existing = this.cachedPageTextures.get(key);
    if (existing) return existing;

    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 1024;
    const ctx = c.getContext('2d')!;

    // Dark-toned vintage Marvel comic paper (#141918) — zero white glare
    const paper = ctx.createLinearGradient(0, 0, 768, 1024);
    paper.addColorStop(0, '#18201e');
    paper.addColorStop(0.5, '#141918');
    paper.addColorStop(1, '#0e1312');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, 768, 1024);

    // Dark halftone comic dot shading
    ctx.fillStyle = 'rgba(16, 185, 129, 0.09)';
    for (let y = 28; y < 996; y += 18) {
      for (let x = 28; x < 740; x += 18) {
        ctx.beginPath();
        ctx.arc(x + ((y / 18) % 2) * 9, y, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Crisp comic page outer border
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 4;
    ctx.strokeRect(22, 22, 724, 980);

    const captions = [
      'EARTH-616 // SORCERER SUPREME',
      'CHAOS NEXUS // REALITY FRACTURE',
      'GAMMA BREACH // UNSTOPPABLE FORCE',
      'LEGION OF DOOM // INCURSION LORDS',
      'BATTLEWORLD // FINAL STAND',
      'MULTIVERSE CONVERGENCE',
    ];
    const caption = captions[Math.min(5, Math.max(0, pageNum - 1))];

    if (pageNum === 6) {
      // Page 6 Double-Page Dark Vintage Multiverse Splash Illustration
      const cx = side === 'left' ? 768 : 0;
      const cy = 512;
      for (let r = 130; r <= 780; r += 110) {
        ctx.strokeStyle = r % 220 === 0 ? 'rgba(245, 158, 11, 0.55)' : 'rgba(16, 185, 129, 0.65)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
      ctx.lineWidth = 3;
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 90, cy + Math.sin(a) * 90);
        ctx.lineTo(cx + Math.cos(a) * 760, cy + Math.sin(a) * 760);
        ctx.stroke();
      }

      ctx.fillStyle = '#09110e';
      ctx.fillRect(46, 42, 676, 60);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3;
      ctx.strokeRect(46, 42, 676, 60);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F59E0B';
      ctx.font = '900 26px Impact, sans-serif';
      ctx.fillText(
        side === 'left' ? 'MULTIVERSE CONVERGENCE // ALL 5 VARIANTS' : 'AVENGERS: DOOMSDAY — FINALE SPREAD',
        384,
        82
      );
    } else if (side === 'right') {
      // RIGHT PAGE (Pages 1-5): Dedicated Doctor Doom Mandala & Latverian Crest Logo
      const rGrad = ctx.createRadialGradient(384, 530, 30, 384, 530, 460);
      rGrad.addColorStop(0, '#092e20');
      rGrad.addColorStop(0.55, '#07140f');
      rGrad.addColorStop(1, '#040806');
      ctx.fillStyle = rGrad;
      ctx.fillRect(36, 112, 696, 882);

      ctx.save();
      ctx.translate(384, 540);
      // Outer & inner emerald-and-gold Doctor Doom Mandala rings
      ctx.strokeStyle = '#10B981';
      ctx.shadowColor = '#10B981';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, 260, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 220, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating sacred geometry hexagram & nested squares
      for (let s = 0; s < 2; s++) {
        ctx.save();
        ctx.rotate((s * Math.PI) / 4);
        ctx.strokeStyle = s === 0 ? '#10B981' : '#F59E0B';
        ctx.lineWidth = 3;
        ctx.strokeRect(-148, -148, 296, 296);
        ctx.restore();
      }

      // Radial rune ticks
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
      ctx.lineWidth = 2.5;
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 226, Math.sin(a) * 226);
        ctx.lineTo(Math.cos(a) * 254, Math.sin(a) * 254);
        ctx.stroke();
      }

      // Center Doctor Doom Latverian Emblem
      ctx.fillStyle = '#062b1e';
      ctx.beginPath();
      ctx.arc(0, 0, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ecfdf5';
      ctx.font = '900 42px Impact, sans-serif';
      ctx.fillText('DOOM', 0, 8);
      ctx.fillStyle = '#F59E0B';
      ctx.font = 'bold 16px ui-monospace, monospace';
      ctx.fillText('LATVERIA', 0, 36);
      ctx.restore();

      // Caption Box
      ctx.fillStyle = '#09120e';
      ctx.fillRect(44, 42, 680, 58);
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 3;
      ctx.strokeRect(44, 42, 680, 58);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#10B981';
      ctx.font = '900 26px Impact, sans-serif';
      ctx.fillText(`DOOM MANDALA // PROJECTOR 0${pageNum}`, 384, 80);
    } else {
      // LEFT PAGE (Pages 1-5): Character Art (replaced by /page-1.png../page-5.png when provided)
      const panelGrad = ctx.createRadialGradient(384, 340, 30, 384, 380, 460);
      if (pageNum === 1) {
        // Doctor Strange: Golden Eldritch portals & crimson Cloak of Levitation
        panelGrad.addColorStop(0, '#451a03');
        panelGrad.addColorStop(0.55, '#1c1008');
        panelGrad.addColorStop(1, '#080a0c');
      } else if (pageNum === 2) {
        // Scarlet Witch: Crimson Chaos Magic hex energy & Darkhold runes
        panelGrad.addColorStop(0, '#7f1d1d');
        panelGrad.addColorStop(0.55, '#2b090e');
        panelGrad.addColorStop(1, '#0a0709');
      } else if (pageNum === 3) {
        // The Hulk: Gamma green shockwaves & shattered debris
        panelGrad.addColorStop(0, '#065f46');
        panelGrad.addColorStop(0.55, '#092419');
        panelGrad.addColorStop(1, '#050a08');
      } else if (pageNum === 4) {
        // Villains Legion: Emerald & cosmic purple/gold incursion storm
        panelGrad.addColorStop(0, '#3b0764');
        panelGrad.addColorStop(0.5, '#062c1e');
        panelGrad.addColorStop(1, '#06080a');
      } else {
        // Page 5 Doomsday Battle: Emerald lightning vs golden shields & crimson hexes
        panelGrad.addColorStop(0, '#064e3b');
        panelGrad.addColorStop(0.5, '#3b0712');
        panelGrad.addColorStop(1, '#050908');
      }

      ctx.fillStyle = panelGrad;
      ctx.fillRect(36, 112, 696, 882);

      // Dynamic radial comic speed-lines
      ctx.save();
      ctx.translate(384, 460);
      ctx.strokeStyle = pageNum === 2 ? 'rgba(239, 68, 68, 0.25)' : pageNum === 1 ? 'rgba(245, 158, 11, 0.25)' : 'rgba(16, 185, 129, 0.25)';
      ctx.lineWidth = 3;
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 18) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 80, Math.sin(a) * 80);
        ctx.lineTo(Math.cos(a) * 520, Math.sin(a) * 520);
        ctx.stroke();
      }
      ctx.restore();

      // Character & Energy Illustrations per Spread
      if (pageNum === 1) {
        // Doctor Strange: Golden Eldritch Mandala Portals + Crimson Cloak Silhouette on Right
        ctx.save();
        ctx.translate(384, 480);
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 5;
        for (const r of [240, 185, 115]) {
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.strokeRect(-130, -130, 260, 260);
        ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-130, -130, 260, 260);
        ctx.restore();

        if (side === 'right') {
          // Billowing Cloak of Levitation silhouette
          ctx.fillStyle = '#991b1b';
          ctx.beginPath();
          ctx.moveTo(384, 240);
          ctx.quadraticCurveTo(560, 420, 590, 880);
          ctx.lineTo(180, 880);
          ctx.quadraticCurveTo(210, 420, 384, 240);
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(384, 235, 58, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (pageNum === 2) {
        // Scarlet Witch: Crimson Chaos Hex Bolts & Crown
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 6;
        for (let b = 0; b < 5; b++) {
          ctx.beginPath();
          ctx.moveTo(80, 220 + b * 140);
          ctx.bezierCurveTo(280, 140 + b * 120, 480, 340 + b * 110, 688, 200 + b * 130);
          ctx.stroke();
        }
        if (side === 'right') {
          ctx.fillStyle = '#450a0a';
          ctx.beginPath();
          ctx.arc(384, 420, 130, 0, Math.PI * 2);
          ctx.fill();
          // Scarlet Crown silhouette
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.moveTo(310, 355);
          ctx.lineTo(340, 250);
          ctx.lineTo(384, 320);
          ctx.lineTo(428, 250);
          ctx.lineTo(458, 355);
          ctx.closePath();
          ctx.fill();
        }
      } else if (pageNum === 3) {
        // The Hulk: Gamma Green Shockwave Rings & Shattered Debris
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 7;
        for (const r of [110, 200, 290, 380]) {
          ctx.beginPath();
          ctx.arc(384, 580, r, Math.PI, Math.PI * 2);
          ctx.stroke();
        }
        // Shattered rock debris chunks
        ctx.fillStyle = '#064e3b';
        for (let d = 0; d < 12; d++) {
          const rx = 90 + (d * 57) % 580;
          const ry = 220 + (d * 83) % 520;
          ctx.fillRect(rx, ry, 42, 34);
        }
        if (side === 'right') {
          // Colossal Gamma Titan silhouette
          ctx.fillStyle = '#047857';
          ctx.beginPath();
          ctx.arc(384, 420, 165, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#065f46';
          ctx.fillRect(210, 450, 348, 420);
        }
      } else if (pageNum === 4) {
        // Multiverse Villains: Towering Silhouettes + Gauntlet / Horned Crown / Steel Mask
        ctx.fillStyle = '#090d12';
        ctx.beginPath();
        ctx.arc(240, 440, 120, 0, Math.PI * 2);
        ctx.arc(520, 440, 120, 0, Math.PI * 2);
        ctx.fill();
        // Horned crown & glowing emerald/gold eyes
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(190, 350);
        ctx.lineTo(140, 200);
        ctx.moveTo(290, 350);
        ctx.lineTo(340, 200);
        ctx.stroke();
        ctx.fillStyle = '#10B981';
        ctx.fillRect(485, 425, 24, 10);
        ctx.fillRect(535, 425, 24, 10);
      } else {
        // Page 5 Doomsday Battle: Clashing Emerald Lightning vs Gold Shield & Crimson Hex
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(80, 180);
        ctx.lineTo(340, 460);
        ctx.lineTo(290, 520);
        ctx.lineTo(395, 760);
        ctx.stroke();

        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(520, 480, 140, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(688, 220);
        ctx.lineTo(420, 480);
        ctx.stroke();
      }

      // Bold Angular Comic Panel Gutters framing the artwork
      ctx.strokeStyle = '#091410';
      ctx.lineWidth = 10;
      ctx.strokeRect(36, 112, 696, 882);
      ctx.beginPath();
      ctx.moveTo(36, 560);
      ctx.lineTo(732, 505);
      ctx.stroke();

      // Crisp Dark-Gold Comic Caption Box
      ctx.fillStyle = '#09120e';
      ctx.fillRect(44, 42, 680, 58);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3;
      ctx.strokeRect(44, 42, 680, 58);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F59E0B';
      ctx.font = '900 26px Impact, sans-serif';
      ctx.fillText(
        side === 'left'
          ? `ISSUE #01 // ${caption} — VARIANT 0${pageNum}`
          : `CHRONICLE MATRIX 0${pageNum} // ${caption}`,
        384,
        80
      );
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cachedPageTextures.set(key, tex);
    return tex;
  }

  public triggerPageTurn(fromPage: number, toPage: number): void {
    if (fromPage >= 0 && fromPage <= 6 && toPage <= 7) {
      const frontP = Math.max(1, Math.min(6, fromPage));
      const backP = Math.max(1, Math.min(6, toPage));
      this.curlMat.uniforms.uFrontTex.value = this.getSpreadTexture('right', frontP);
      this.curlMat.uniforms.uBackTex.value = this.getSpreadTexture('left', backP);
      this.turnProgress = 0;
      this.turnActive = true;
      this.curlMesh.visible = true;
    }
  }

  public update(
    pageIndex: number, // 0 = Closed Front, 1..5 = Pages 1..5, 6 = Page 6 All 5, 7 = Closed Back
    clones: CapturedClone[],
    dt: number,
    elapsed: number,
    nowMs: number
  ): void {
    const isOpen = pageIndex >= 1 && pageIndex <= 6;

    // Hide open spread pages/blocks completely when closed so only a single thick closed tome renders at x=0
    this.leftPage.visible = isOpen;
    this.rightPage.visible = isOpen;
    this.leftBlock.visible = isOpen;
    this.rightBlock.visible = isOpen;
    this.spineProjectorRing.visible = isOpen;
    this.closedPageBlock.visible = !isOpen;
    this.closedPageBlock.position.x = pageIndex === 7 ? -PAGE_W * 0.5 : PAGE_W * 0.5;

    // Center the tome cleanly depending on whether it's closed front, open spread, or closed back
    const targetX = pageIndex === 0 ? -PAGE_W * 0.5 : pageIndex === 7 ? PAGE_W * 0.5 : 0;
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, targetX, dt * 6);

    // Animate Front & Back Covers (zero left overhang when closed at pageIndex === 0)
    const targetFrontRot = pageIndex === 0 ? 0 : -Math.PI + 0.04;
    const targetBackRot = pageIndex === 7 ? -Math.PI + 0.04 : 0;
    this.frontCoverPivot.visible = pageIndex <= 6;
    this.backCoverPivot.visible = pageIndex >= 1;
    this.frontCoverPivot.rotation.y = THREE.MathUtils.lerp(
      this.frontCoverPivot.rotation.y,
      targetFrontRot,
      dt * 6
    );
    this.backCoverPivot.rotation.y = THREE.MathUtils.lerp(
      this.backCoverPivot.rotation.y,
      targetBackRot,
      dt * 6
    );
    this.backCoverPivot.position.z = pageIndex === 7 ? 0.02 : -0.16;
    this.claspMesh.scale.y = pageIndex === 7 ? 1.1 : 0.85;

    // Update base spread textures when pageIndex changes
    if (isOpen && this.currentDisplayedPage !== pageIndex) {
      this.currentDisplayedPage = pageIndex;
      this.leftPageMat.map = this.getSpreadTexture('left', pageIndex);
      this.leftPageMat.needsUpdate = true;
      this.rightPageMat.map = this.getSpreadTexture('right', pageIndex);
      this.rightPageMat.needsUpdate = true;
    }

    // Animate 3D vertex-bending paper curl over 0.65 seconds
    if (this.turnActive) {
      this.turnProgress = Math.min(1, this.turnProgress + dt / 0.65);
      this.curlMat.uniforms.uTurnProgress.value = this.turnProgress;
      if (this.turnProgress >= 1) {
        this.turnActive = false;
        this.curlMesh.visible = false;
      }
    }

    // Update Upright 3D Volumetric Hologram Clones & Projector Beam (disabled on Page 6!)
    this.motePoints.visible = isOpen;
    this.projectorBeamMesh.visible = isOpen && pageIndex <= 5;
    this.projectorBeamMat.uniforms.uTime.value = elapsed;
    this.spineProjectorRing.rotation.z = elapsed * 0.6;

    if (isOpen) {
      for (let i = 0; i < this.motePositions.length / 3; i++) {
        this.motePositions[i * 3 + 2] += dt * 0.95;
        if (this.motePositions[i * 3 + 2] > 3.2) {
          this.motePositions[i * 3 + 2] = 0.02;
        }
      }
      this.motePoints.geometry.attributes.position.needsUpdate = true;
    }

    // Cross-fade hologram during 0.65s page turn so turning page never slices through faces
    const turnFade = this.turnActive ? Math.abs(this.turnProgress - 0.5) * 2.0 : 1.0;

    // Compact staggered 2-row pyramid V-formation (all 5 cleanly separated inside 9:16 crop)
    const vFormation: Array<[number, number, number]> = [
      [-1.18, 0.72, 0.85], // Back Left
      [0.0, 0.84, 0.85],   // Back Center
      [1.18, 0.72, 0.85],  // Back Right
      [-0.62, -0.35, 0.94], // Front Left
      [0.62, -0.35, 0.94],  // Front Right
    ];

    for (let i = 0; i < MAX_CLONES; i++) {
      const mesh = this.hologramMeshes[i];
      const clone = clones[i];
      if (!isOpen || !clone || clone.frames.length === 0) {
        mesh.visible = false;
        continue;
      }

      if (pageIndex >= 1 && pageIndex <= 5) {
        // Pages 1..5: locked strictly at center x = 0 over spine with full headroom
        const showThis = i === pageIndex - 1;
        mesh.visible = showThis;
        if (showThis) {
          mesh.position.set(0, -0.15, 1.78);
          mesh.scale.setScalar(1.0);
        }
      } else {
        // Page 6: 2-row pyramid tightly centered around x = 0 without overlapping
        mesh.visible = true;
        const [vx, vy, vz] = vFormation[i];
        mesh.position.set(vx, vy, vz);
        mesh.scale.setScalar(0.44);
      }

      if (mesh.visible) {
        const ageSec = Math.max(0, (nowMs - clone.createdAt) / 1000);
        const cycle = (ageSec / 3.0) % 2.0;
        const pingPong = cycle <= 1.0 ? cycle : 2.0 - cycle;
        const frameIdx = Math.min(
          clone.frames.length - 1,
          Math.max(0, Math.round(pingPong * (clone.frames.length - 1)))
        );
        const tex = this.hologramTextures[i];
        tex.image.data = clone.frames[frameIdx];
        tex.needsUpdate = true;
        this.hologramMats[i].uniforms.uTime.value = elapsed;
        this.hologramMats[i].uniforms.uOpacity.value = 0.9 * turnFade;
      }
    }
  }

  public dispose(): void {
    for (const tex of this.hologramTextures) tex.dispose();
    for (const tex of this.cachedPageTextures.values()) tex.dispose();
  }
}
