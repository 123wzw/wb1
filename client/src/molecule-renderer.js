import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_PERF_TUNING, } from './types';
import { loadWASM } from './wasm-loader';
const ELEMENT_RADII = {
    H: 0.25, C: 0.50, N: 0.45, O: 0.42, F: 0.38,
    Cl: 0.60, Br: 0.68, I: 0.78, P: 0.65, S: 0.62,
    B: 0.52, Li: 0.72, Na: 0.88, K: 1.02, Ca: 0.90,
    Fe: 0.65, Zn: 0.62, Mg: 0.75, Cu: 0.65, Mn: 0.65,
    Al: 0.68, Si: 0.60, Au: 0.68, Ag: 0.72, Hg: 0.70,
    Pb: 0.75,
};
const ELEMENT_COLORS = {
    H: 0xffffff, C: 0x333333, N: 0x0000ff, O: 0xff0000,
    F: 0x00ff00, Cl: 0x00ff00, Br: 0x8b0000, I: 0x4b0082,
    P: 0xffa500, S: 0xffff00, B: 0xffb6c1, Li: 0xcc80ff,
    Na: 0xab5cf2, K: 0x8f40d4, Ca: 0x3dff00, Fe: 0xe06633,
    Zn: 0x7d80b0, Mg: 0x8aff00, Cu: 0xc88033, Mn: 0x9c7ac7,
    Al: 0xbfa6a6, Si: 0xf0c8a0, Au: 0xffd123, Ag: 0xc0c0c0,
    Hg: 0xb8b8d0, Pb: 0x575961,
};
const DEFAULT_RADIUS = 0.5;
const DEFAULT_COLOR = 0xff1493;
const HIGHLIGHT_COLOR = 0x00ffff;
const BOND_RADIUS = 0.12;
const LABEL_FONT = '13px "JetBrains Mono", Menlo, Consolas, monospace';
export class MoleculeRenderer {
    container;
    scene;
    camera;
    renderer;
    controls;
    raycaster;
    pointer;
    moleculeGroup;
    atomsGroup;
    bondsGroup;
    pointsGroup;
    atomMeshes = new Map();
    originalColors = new Map();
    highlightedAtoms = new Set();
    atomData = new Map();
    instancedMeshes = new Map();
    atomToInstance = new Map();
    instancedBaseColors = new Map();
    pointsMesh = null;
    atomIndexToPointIndex = new Map();
    pointBaseColors = null;
    wasm = null;
    callbacks;
    animationId = 0;
    lastTransformEmit = 0;
    suppressEmit = false;
    _dragMode = 'none';
    _dragBtn = -1;
    _dragStart = { x: 0, y: 0 };
    _dragStartEuler = { x: 0, y: 0, z: 0 };
    _dragStartPos = { x: 0, y: 0, z: 0 };
    _pendingPick = true;
    _showAtomLabels = true;
    _hoverAtomId = null;
    _labelDiv = null;
    _renderMode = 'auto';
    _activeRenderMode = 'ballstick';
    _perf = { ...DEFAULT_PERF_TUNING };
    _currentMolecule = null;
    _frameTimes = [];
    _lastFpsEmit = 0;
    _isInteracting = false;
    _basePixelRatio = 1;
    localTransform = {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: 1,
    };
    constructor(container, callbacks = {}) {
        this.container = container;
        this.callbacks = callbacks;
        this._basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x0a0a12);
        this.scene.fog = new THREE.Fog(0x0a0a12, 50, 200);
        const { clientWidth: w, clientHeight: h } = container;
        this.camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 1000);
        this.camera.position.set(0, 0, 25);
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        this.renderer.setPixelRatio(this._basePixelRatio);
        this.renderer.setSize(w, h);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        container.appendChild(this.renderer.domElement);
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableRotate = false;
        this.controls.enablePan = false;
        this.controls.enableZoom = true;
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.zoomSpeed = 0.9;
        this.controls.minDistance = 5;
        this.controls.maxDistance = 200;
        this.controls.target.set(0, 0, 0);
        this.controls.update();
        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this.setupLights();
        this.setupAxesHelper();
        this.moleculeGroup = new THREE.Group();
        this.scene.add(this.moleculeGroup);
        this.atomsGroup = new THREE.Group();
        this.bondsGroup = new THREE.Group();
        this.pointsGroup = new THREE.Group();
        this.moleculeGroup.add(this.atomsGroup, this.bondsGroup, this.pointsGroup);
        this.setupTooltip();
        this.setupEvents();
        this.animate();
        this.initWASM();
    }
    setupTooltip() {
        this._labelDiv = document.createElement('div');
        Object.assign(this._labelDiv.style, {
            position: 'absolute',
            pointerEvents: 'none',
            background: 'rgba(10, 12, 24, 0.92)',
            border: '1px solid rgba(0, 255, 255, 0.35)',
            color: '#e6faff',
            padding: '6px 10px',
            borderRadius: '6px',
            fontFamily: LABEL_FONT,
            fontSize: '12px',
            lineHeight: '1.45',
            zIndex: '100',
            display: 'none',
            backdropFilter: 'blur(6px)',
            boxShadow: '0 4px 18px rgba(0,0,0,0.5)',
            transform: 'translate(12px, -12px)',
            whiteSpace: 'nowrap',
        });
        this.container.style.position = this.container.style.position || 'relative';
        this.container.appendChild(this._labelDiv);
    }
    setupLights() {
        const ambient = new THREE.AmbientLight(0xffffff, 0.45);
        this.scene.add(ambient);
        const dir1 = new THREE.DirectionalLight(0xffffff, 0.9);
        dir1.position.set(5, 10, 7);
        dir1.castShadow = true;
        dir1.shadow.mapSize.width = 1024;
        dir1.shadow.mapSize.height = 1024;
        this.scene.add(dir1);
        const dir2 = new THREE.DirectionalLight(0x8888ff, 0.4);
        dir2.position.set(-6, -4, -8);
        this.scene.add(dir2);
        const fill = new THREE.PointLight(0xffffff, 0.5, 100);
        fill.position.set(0, 0, 30);
        this.scene.add(fill);
    }
    setupAxesHelper() {
        const axes = new THREE.AxesHelper(2);
        axes.position.set(-18, -14, 0);
        this.scene.add(axes);
    }
    async initWASM() {
        try {
            this.wasm = await loadWASM();
        }
        catch (e) {
            console.warn('[Renderer] WASM 初始化失败:', e);
        }
    }
    setupEvents() {
        window.addEventListener('resize', this.handleResize);
        this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
        this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
        this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
        this.renderer.domElement.addEventListener('pointerleave', this.handlePointerUp);
        this.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
        this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    }
    handleResize = () => {
        const { clientWidth: w, clientHeight: h } = this.container;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
    };
    handlePointerDown = (e) => {
        e.target.setPointerCapture?.(e.pointerId);
        this._pendingPick = true;
        this._dragStart = { x: e.clientX, y: e.clientY };
        this._dragBtn = e.button;
        if (e.button === 2 || e.shiftKey) {
            this._dragMode = 'pan';
        }
        else if (e.button === 0) {
            this._dragMode = 'rotate';
        }
        else {
            this._dragMode = 'none';
        }
        if (this._dragMode !== 'none') {
            this._dragStartEuler = {
                x: this.moleculeGroup.rotation.x,
                y: this.moleculeGroup.rotation.y,
                z: this.moleculeGroup.rotation.z,
            };
            this._dragStartPos = {
                x: this.moleculeGroup.position.x,
                y: this.moleculeGroup.position.y,
                z: this.moleculeGroup.position.z,
            };
        }
        this.updatePointer(e);
    };
    handlePointerMove = (e) => {
        this.updatePointer(e);
        this._isInteracting = true;
        const didDrag = this._dragMode !== 'none';
        if (didDrag && !this.suppressEmit) {
            const dx = e.clientX - this._dragStart.x;
            const dy = e.clientY - this._dragStart.y;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                this._pendingPick = false;
            }
            if (this._dragMode === 'rotate') {
                const rotSpeed = 0.0075;
                this.moleculeGroup.rotation.y = this._dragStartEuler.y + dx * rotSpeed;
                this.moleculeGroup.rotation.x = THREE.MathUtils.clamp(this._dragStartEuler.x + dy * rotSpeed, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
                this.localTransform.rotation.x = this.moleculeGroup.rotation.x;
                this.localTransform.rotation.y = this.moleculeGroup.rotation.y;
                this.localTransform.rotation.z = this.moleculeGroup.rotation.z;
            }
            else if (this._dragMode === 'pan') {
                const panSpeed = 0.015;
                const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
                const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
                const delta = new THREE.Vector3()
                    .addScaledVector(right, -dx * panSpeed)
                    .addScaledVector(up, dy * panSpeed);
                this.moleculeGroup.position.set(this._dragStartPos.x + delta.x, this._dragStartPos.y + delta.y, this._dragStartPos.z + delta.z);
                this.localTransform.position.x = this.moleculeGroup.position.x;
                this.localTransform.position.y = this.moleculeGroup.position.y;
                this.localTransform.position.z = this.moleculeGroup.position.z;
            }
            this.emitTransformIfThrottled(this._dragMode);
        }
        if (!didDrag) {
            this.updateHover(e);
        }
        else {
            this.hideTooltip();
        }
    };
    hideTooltip() {
        if (this._labelDiv && this._labelDiv.style.display !== 'none') {
            this._labelDiv.style.display = 'none';
        }
        if (this._hoverAtomId !== null) {
            const prev = this._hoverAtomId;
            this._hoverAtomId = null;
            this.callbacks.onAtomHover?.(null);
            this.callbacks.onAtomPick?.(prev, true); // no-op: 仅 onAtomHover 语义
        }
    }
    updateHover(e) {
        if (!this._showAtomLabels || !this._currentMolecule) {
            this.hideTooltip();
            return;
        }
        this.raycaster.setFromCamera(this.pointer, this.camera);
        let atomId = null;
        if (this._activeRenderMode === 'points' && this.pointsMesh) {
            this.raycaster.params.Points = { threshold: this._perf.pointSize * 0.6 };
            const hits = this.raycaster.intersectObject(this.pointsMesh, false);
            if (hits.length > 0) {
                const idx = hits[0].index ?? -1;
                if (idx >= 0) {
                    for (const [aid, pidx] of this.atomIndexToPointIndex.entries()) {
                        if (pidx === idx) {
                            atomId = aid;
                            break;
                        }
                    }
                }
            }
        }
        else if (this._activeRenderMode === 'instanced' && this.instancedMeshes.size > 0) {
            const targets = Array.from(this.instancedMeshes.values());
            const hits = this.raycaster.intersectObjects(targets, false);
            if (hits.length > 0 && hits[0].instanceId != null) {
                const iMesh = hits[0].object;
                const element = [...this.instancedMeshes.entries()].find(([, m]) => m === iMesh)?.[0];
                if (element) {
                    for (const [aid, rec] of this.atomToInstance.entries()) {
                        if (rec.element === element && rec.index === hits[0].instanceId) {
                            atomId = aid;
                            break;
                        }
                    }
                }
            }
        }
        else {
            const meshes = Array.from(this.atomMeshes.values());
            const hits = this.raycaster.intersectObjects(meshes, false);
            if (hits.length > 0) {
                atomId = hits[0].object.userData.atomId;
            }
        }
        const rect = this.renderer.domElement.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        if (atomId === this._hoverAtomId) {
            if (atomId !== null)
                this.positionTooltip(sx, sy, atomId);
            return;
        }
        this._hoverAtomId = atomId;
        if (atomId === null) {
            this.hideTooltip();
            this.callbacks.onAtomHover?.(null);
            return;
        }
        this.positionTooltip(sx, sy, atomId);
        this.callbacks.onAtomHover?.(atomId, { x: sx, y: sy });
    }
    positionTooltip(sx, sy, atomId) {
        if (!this._labelDiv)
            return;
        const atom = this.atomData.get(atomId);
        if (!atom)
            return;
        const elem = (atom.element || '?').toUpperCase();
        const coords = `(${atom.position.x.toFixed(2)}, ${atom.position.y.toFixed(2)}, ${atom.position.z.toFixed(2)})`;
        let label = `<b style="color:#00e5ff; font-size:14px">${elem}<sub style="font-size:10px; opacity:0.7">#${atom.id}</sub></b>`;
        if (atom.residueName || atom.chainId) {
            label += `<br><span style="opacity:0.75">${atom.chainId ? '链 ' + atom.chainId + ' · ' : ''}${atom.residueName || ''}${typeof atom.residueNumber === 'number' ? ' ' + atom.residueNumber : ''}</span>`;
        }
        label += `<br><span style="opacity:0.6; font-size:11px">${coords}</span>`;
        this._labelDiv.innerHTML = label;
        this._labelDiv.style.display = 'block';
        const tw = this._labelDiv.offsetWidth;
        const th = this._labelDiv.offsetHeight;
        const cw = this.container.clientWidth;
        const ch = this.container.clientHeight;
        let left = sx + 14;
        let top = sy - th - 8;
        if (left + tw > cw - 4)
            left = sx - tw - 14;
        if (top < 4)
            top = sy + 14;
        if (top + th > ch - 4)
            top = ch - th - 4;
        this._labelDiv.style.left = `${Math.max(4, left)}px`;
        this._labelDiv.style.top = `${Math.max(4, top)}px`;
    }
    handlePointerUp = (e) => {
        this._isInteracting = false;
        if (this._pendingPick) {
            this.updatePointer(e);
            this.doPick(e.shiftKey || e.ctrlKey);
        }
        this._dragMode = 'none';
        this._dragBtn = -1;
        setTimeout(() => this.updateHover(e), 40);
    };
    handleWheel = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._isInteracting = true;
        if (this.suppressEmit)
            return;
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        const newScale = Math.max(0.1, Math.min(100, this.moleculeGroup.scale.x * delta));
        this.moleculeGroup.scale.setScalar(newScale);
        this.localTransform.scale = newScale;
        this.emitTransformIfThrottled('wheel');
        setTimeout(() => { this._isInteracting = false; }, 120);
    };
    emitTransformIfThrottled(reason) {
        const now = performance.now();
        if (now - this.lastTransformEmit < 16)
            return;
        this.lastTransformEmit = now;
        // 安全钳位
        const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
        this.localTransform.position.x = clamp(this.localTransform.position.x, -500, 500);
        this.localTransform.position.y = clamp(this.localTransform.position.y, -500, 500);
        this.localTransform.position.z = clamp(this.localTransform.position.z, -500, 500);
        this.localTransform.scale = clamp(this.localTransform.scale, 0.05, 50);
        // NaN 自检
        const checks = [this.localTransform.position.x, this.localTransform.position.y, this.localTransform.position.z, this.localTransform.rotation.x, this.localTransform.rotation.y, this.localTransform.rotation.z, this.localTransform.scale];
        if (checks.some(n => typeof n !== 'number' || !isFinite(n))) {
            if (typeof window !== 'undefined' && window.__dbgReport) {
                window.__dbgReport('renderer:nan_detected_presolve', { reason, payload: JSON.stringify(this.localTransform).slice(0, 300) });
            }
            this.resetTransform();
            return;
        }
        if (typeof window !== 'undefined' && window.__dbgReport && Math.random() < 0.02) {
            window.__dbgReport('controls:change_molgrouponly', {
                reason,
                rotX: +this.localTransform.rotation.x.toFixed(4),
                rotY: +this.localTransform.rotation.y.toFixed(4),
                pos: {
                    x: +this.localTransform.position.x.toFixed(3),
                    y: +this.localTransform.position.y.toFixed(3),
                },
                scale: +this.localTransform.scale.toFixed(3),
            });
        }
        this.callbacks.onTransformChange?.(this.localTransform);
    }
    updatePointer(e) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }
    doPick(multi) {
        this.raycaster.setFromCamera(this.pointer, this.camera);
        let atomId = null;
        if (this._activeRenderMode === 'points' && this.pointsMesh) {
            this.raycaster.params.Points = { threshold: this._perf.pointSize * 0.6 };
            const hits = this.raycaster.intersectObject(this.pointsMesh, false);
            if (hits.length > 0) {
                const idx = hits[0].index ?? -1;
                if (idx >= 0) {
                    for (const [aid, pidx] of this.atomIndexToPointIndex.entries()) {
                        if (pidx === idx) {
                            atomId = aid;
                            break;
                        }
                    }
                }
            }
        }
        else if (this._activeRenderMode === 'instanced' && this.instancedMeshes.size > 0) {
            const targets = Array.from(this.instancedMeshes.values());
            const hits = this.raycaster.intersectObjects(targets, false);
            if (hits.length > 0 && hits[0].instanceId != null) {
                const iMesh = hits[0].object;
                const element = [...this.instancedMeshes.entries()].find(([, m]) => m === iMesh)?.[0];
                if (element) {
                    for (const [aid, rec] of this.atomToInstance.entries()) {
                        if (rec.element === element && rec.index === hits[0].instanceId) {
                            atomId = aid;
                            break;
                        }
                    }
                }
            }
        }
        else {
            const meshes = Array.from(this.atomMeshes.values());
            const hits = this.raycaster.intersectObjects(meshes, false);
            if (hits.length > 0) {
                atomId = hits[0].object.userData.atomId;
            }
        }
        if (atomId !== null) {
            if (multi) {
                if (this.highlightedAtoms.has(atomId)) {
                    this.highlightedAtoms.delete(atomId);
                }
                else {
                    this.highlightedAtoms.add(atomId);
                }
            }
            else {
                if (this.highlightedAtoms.size === 1 && this.highlightedAtoms.has(atomId)) {
                    this.highlightedAtoms.clear();
                }
                else {
                    this.highlightedAtoms.clear();
                    this.highlightedAtoms.add(atomId);
                }
            }
            this.applyHighlights();
            this.callbacks.onHighlightChange?.(Array.from(this.highlightedAtoms));
            this.callbacks.onAtomPick?.(atomId, multi);
        }
        else if (!multi) {
            if (this.highlightedAtoms.size > 0) {
                this.highlightedAtoms.clear();
                this.applyHighlights();
                this.callbacks.onHighlightChange?.([]);
                this.callbacks.onAtomPick?.(null, false);
            }
        }
    }
    loadMolecule(data) {
        this.clearMolecule();
        this._currentMolecule = data;
        for (const a of data.atoms)
            this.atomData.set(a.id, a);
        const atomCount = data.atoms.length;
        const bondCount = data.bonds.length;
        let decidedMode = this._renderMode;
        if (decidedMode === 'auto') {
            if (this._perf.forcePointsMode)
                decidedMode = 'points';
            else if (atomCount > this._perf.lodAtomThreshold * 4)
                decidedMode = 'points';
            else if (atomCount > this._perf.lodAtomThreshold && this._perf.instancedMesh)
                decidedMode = 'instanced';
            else
                decidedMode = this._perf.instancedMesh && atomCount > 100 ? 'instanced' : 'ballstick';
        }
        this._activeRenderMode = decidedMode;
        this.callbacks.onRenderModeChange?.(decidedMode, `atoms=${atomCount} bonds=${bondCount} threshold=${this._perf.lodAtomThreshold}`);
        const sphereGeom = new THREE.SphereGeometry(1, 18, 12);
        const cylinderGeom = new THREE.CylinderGeometry(1, 1, 1, 8);
        const matCache = {};
        const getMat = (element) => {
            const key = element;
            if (matCache[key])
                return matCache[key];
            const color = ELEMENT_COLORS[element.toUpperCase()] ?? DEFAULT_COLOR;
            const mat = new THREE.MeshStandardMaterial({
                color, roughness: 0.38, metalness: 0.12,
            });
            matCache[key] = mat;
            return mat;
        };
        const dummy = new THREE.Object3D();
        const tmpColor = new THREE.Color();
        const boundingBox = new THREE.Box3();
        if (decidedMode === 'points') {
            const posArr = new Float32Array(atomCount * 3);
            const colArr = new Float32Array(atomCount * 3);
            const sizeArr = new Float32Array(atomCount);
            this.pointBaseColors = colArr;
            let i = 0;
            for (const atom of data.atoms) {
                const el = atom.element.toUpperCase();
                const r = ELEMENT_RADII[el] ?? DEFAULT_RADIUS;
                const color = ELEMENT_COLORS[el] ?? DEFAULT_COLOR;
                posArr[i * 3] = atom.position.x;
                posArr[i * 3 + 1] = atom.position.y;
                posArr[i * 3 + 2] = atom.position.z;
                tmpColor.setHex(color);
                colArr[i * 3] = tmpColor.r;
                colArr[i * 3 + 1] = tmpColor.g;
                colArr[i * 3 + 2] = tmpColor.b;
                sizeArr[i] = r * this._perf.pointSize * 0.7;
                this.atomIndexToPointIndex.set(atom.id, i);
                this.originalColors.set(atom.id, color);
                boundingBox.expandByPoint(new THREE.Vector3(atom.position.x, atom.position.y, atom.position.z));
                i++;
            }
            const pg = new THREE.BufferGeometry();
            pg.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
            pg.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
            pg.setAttribute('pointSize', new THREE.BufferAttribute(sizeArr, 1));
            const pointMat = new THREE.ShaderMaterial({
                uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
                vertexColors: true,
                transparent: true,
                depthWrite: true,
                vertexShader: `
          attribute float pointSize;
          varying vec3 vColor;
          uniform float uPixelRatio;
          void main() {
            vColor = color;
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = pointSize * 220.0 * uPixelRatio / -mvPos.z;
            gl_Position = projectionMatrix * mvPos;
          }
        `,
                fragmentShader: `
          varying vec3 vColor;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = dot(c, c);
            if (d > 0.25) discard;
            float a = smoothstep(0.25, 0.20, d);
            vec3 n = normalize(vec3(c, sqrt(max(0.0, 0.25 - d))));
            float diff = max(0.0, dot(n, normalize(vec3(0.4, 0.6, 0.9))));
            vec3 col = vColor * (0.35 + 0.75 * diff) + vec3(0.15) * pow(diff, 6.0);
            gl_FragColor = vec4(col, a);
          }
        `,
            });
            this.pointsMesh = new THREE.Points(pg, pointMat);
            this.pointsGroup.add(this.pointsMesh);
        }
        else if (decidedMode === 'instanced') {
            const byElement = new Map();
            for (const atom of data.atoms) {
                const el = atom.element.toUpperCase();
                if (!byElement.has(el))
                    byElement.set(el, []);
                byElement.get(el).push(atom);
            }
            for (const [element, atoms] of byElement.entries()) {
                const mat = getMat(element);
                const iMesh = new THREE.InstancedMesh(sphereGeom, mat, atoms.length);
                iMesh.castShadow = atomCount < 15000;
                iMesh.receiveShadow = false;
                iMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
                const baseColorArr = new Float32Array(atoms.length * 3);
                const baseColorHex = ELEMENT_COLORS[element] ?? DEFAULT_COLOR;
                tmpColor.setHex(baseColorHex);
                atoms.forEach((atom, j) => {
                    const r = ELEMENT_RADII[element] ?? DEFAULT_RADIUS;
                    dummy.position.set(atom.position.x, atom.position.y, atom.position.z);
                    dummy.scale.setScalar(r * 2);
                    dummy.updateMatrix();
                    iMesh.setMatrixAt(j, dummy.matrix);
                    this.atomToInstance.set(atom.id, { element, index: j });
                    this.originalColors.set(atom.id, baseColorHex);
                    baseColorArr[j * 3] = tmpColor.r;
                    baseColorArr[j * 3 + 1] = tmpColor.g;
                    baseColorArr[j * 3 + 2] = tmpColor.b;
                    boundingBox.expandByPoint(dummy.position);
                });
                iMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(atoms.length * 3), 3);
                iMesh.instanceColor.set(baseColorArr);
                iMesh.instanceColor.needsUpdate = true;
                iMesh.instanceMatrix.needsUpdate = true;
                this.instancedBaseColors.set(element, baseColorArr);
                this.instancedMeshes.set(element, iMesh);
                this.atomsGroup.add(iMesh);
            }
        }
        else {
            for (const atom of data.atoms) {
                const radius = ELEMENT_RADII[atom.element.toUpperCase()] ?? DEFAULT_RADIUS;
                const mesh = new THREE.Mesh(sphereGeom, getMat(atom.element));
                mesh.position.set(atom.position.x, atom.position.y, atom.position.z);
                mesh.scale.setScalar(radius * 2);
                mesh.castShadow = true;
                mesh.receiveShadow = true;
                mesh.userData.atomId = atom.id;
                mesh.userData.element = atom.element;
                this.atomMeshes.set(atom.id, mesh);
                this.originalColors.set(atom.id, mesh.material.color.getHex());
                this.atomsGroup.add(mesh);
                boundingBox.expandByPoint(mesh.position);
            }
        }
        const maxBonds = this._perf.bondRenderLimit;
        if (decidedMode !== 'points' && bondCount > 0) {
            const step = bondCount > maxBonds * 2 ? 3 : bondCount > maxBonds ? 2 : 1;
            for (let bi = 0; bi < bondCount; bi += step) {
                const bond = data.bonds[bi];
                const a1 = data.atoms[bond.atom1];
                const a2 = data.atoms[bond.atom2];
                if (!a1 || !a2)
                    continue;
                const p1 = new THREE.Vector3(a1.position.x, a1.position.y, a1.position.z);
                const p2 = new THREE.Vector3(a2.position.x, a2.position.y, a2.position.z);
                if (bond.order <= 1 || step > 1) {
                    this.addBond(p1, p2, bond.atom1, bond.atom2, cylinderGeom);
                }
                else if (bond.order === 2) {
                    const dir = new THREE.Vector3().subVectors(p2, p1).normalize();
                    const perp = this.getPerpendicular(dir);
                    this.addBond(p1.clone().addScaledVector(perp, BOND_RADIUS * 1.8), p2.clone().addScaledVector(perp, BOND_RADIUS * 1.8), bond.atom1, bond.atom2, cylinderGeom);
                    this.addBond(p1.clone().addScaledVector(perp, -BOND_RADIUS * 1.8), p2.clone().addScaledVector(perp, -BOND_RADIUS * 1.8), bond.atom1, bond.atom2, cylinderGeom);
                }
                else {
                    const dir = new THREE.Vector3().subVectors(p2, p1).normalize();
                    const perp = this.getPerpendicular(dir);
                    this.addBond(p1, p2, bond.atom1, bond.atom2, cylinderGeom);
                    this.addBond(p1.clone().addScaledVector(perp, BOND_RADIUS * 3), p2.clone().addScaledVector(perp, BOND_RADIUS * 3), bond.atom1, bond.atom2, cylinderGeom);
                    this.addBond(p1.clone().addScaledVector(perp, -BOND_RADIUS * 3), p2.clone().addScaledVector(perp, -BOND_RADIUS * 3), bond.atom1, bond.atom2, cylinderGeom);
                }
            }
        }
        sphereGeom.dispose();
        cylinderGeom.dispose();
        const center = new THREE.Vector3();
        boundingBox.getCenter(center);
        const size = new THREE.Vector3();
        boundingBox.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);
        const targetDistance = maxDim * 2.5 + 10;
        this.camera.position.set(0, 0, targetDistance);
        this.camera.near = Math.max(0.1, targetDistance / 100);
        this.camera.far = targetDistance * 20;
        this.camera.updateProjectionMatrix();
        this.controls.target.set(0, 0, 0);
        this.controls.minDistance = Math.max(3, maxDim * 0.4);
        this.controls.maxDistance = targetDistance * 8;
        this.controls.update();
        this.callbacks.onMoleculeLoaded?.(data);
        this.resetTransform();
    }
    getPerpendicular(v) {
        const abs = new THREE.Vector3(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
        let up;
        if (abs.x <= abs.y && abs.x <= abs.z) {
            up = new THREE.Vector3(1, 0, 0);
        }
        else if (abs.y <= abs.x && abs.y <= abs.z) {
            up = new THREE.Vector3(0, 1, 0);
        }
        else {
            up = new THREE.Vector3(0, 0, 1);
        }
        return new THREE.Vector3().crossVectors(v, up).normalize();
    }
    addBond(p1, p2, atom1, atom2, geom) {
        const dir = new THREE.Vector3().subVectors(p2, p1);
        const length = dir.length();
        if (length < 0.01)
            return;
        const c1 = this.originalColors.get(atom1) ?? 0xaaaaaa;
        const c2 = this.originalColors.get(atom2) ?? 0xaaaaaa;
        const mat1 = new THREE.MeshStandardMaterial({ color: c1, roughness: 0.42, metalness: 0.1 });
        const mat2 = new THREE.MeshStandardMaterial({ color: c2, roughness: 0.42, metalness: 0.1 });
        const half = length / 2;
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
        const cyl1 = new THREE.Mesh(geom, mat1);
        cyl1.scale.set(BOND_RADIUS, half, BOND_RADIUS);
        cyl1.position.copy(p1).addScaledVector(dir.clone().normalize(), half / 2);
        cyl1.lookAt(p2);
        cyl1.rotateX(Math.PI / 2);
        cyl1.castShadow = false;
        this.bondsGroup.add(cyl1);
        const cyl2 = new THREE.Mesh(geom, mat2);
        cyl2.scale.set(BOND_RADIUS, half, BOND_RADIUS);
        cyl2.position.copy(mid).addScaledVector(dir.clone().normalize(), half / 2);
        cyl2.lookAt(p2);
        cyl2.rotateX(Math.PI / 2);
        cyl2.castShadow = false;
        this.bondsGroup.add(cyl2);
    }
    clearMolecule() {
        while (this.atomsGroup.children.length > 0) {
            const obj = this.atomsGroup.children[0];
            this.atomsGroup.remove(obj);
            if (obj instanceof THREE.InstancedMesh) {
                obj.geometry.dispose();
                if (Array.isArray(obj.material))
                    obj.material.forEach(m => m.dispose());
                else
                    obj.material.dispose();
            }
            else {
                obj.geometry?.dispose?.();
                const mat = obj.material;
                if (Array.isArray(mat))
                    mat.forEach(m => m.dispose());
                else
                    mat?.dispose?.();
            }
        }
        while (this.bondsGroup.children.length > 0) {
            const obj = this.bondsGroup.children[0];
            this.bondsGroup.remove(obj);
            const mesh = obj;
            mesh.geometry?.dispose?.();
            if (Array.isArray(mesh.material))
                mesh.material.forEach(m => m.dispose());
            else
                mesh.material?.dispose?.();
        }
        while (this.pointsGroup.children.length > 0) {
            const obj = this.pointsGroup.children[0];
            this.pointsGroup.remove(obj);
            if (obj instanceof THREE.Points) {
                obj.geometry.dispose();
                obj.material.dispose();
            }
        }
        this.atomMeshes.clear();
        this.instancedMeshes.clear();
        this.atomToInstance.clear();
        this.instancedBaseColors.clear();
        this.atomIndexToPointIndex.clear();
        this.pointBaseColors = null;
        this.pointsMesh = null;
        this.originalColors.clear();
        this.highlightedAtoms.clear();
        this.atomData.clear();
        this._currentMolecule = null;
        this._hoverAtomId = null;
        this.hideTooltip();
    }
    setTransform(transform) {
        const checks = [
            transform?.position?.x, transform?.position?.y, transform?.position?.z,
            transform?.rotation?.x, transform?.rotation?.y, transform?.rotation?.z, transform?.scale,
        ];
        if (checks.some(n => typeof n !== 'number' || !isFinite(n)) || typeof transform.scale !== 'number' || transform.scale <= 0) {
            if (typeof window !== 'undefined' && window.__dbgReport) {
                window.__dbgReport('renderer:setTransform_dropped_nan', { payload: JSON.stringify(transform).slice(0, 300) });
            }
            return;
        }
        const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
        const safeTransform = {
            position: {
                x: clamp(transform.position.x, -500, 500),
                y: clamp(transform.position.y, -500, 500),
                z: clamp(transform.position.z, -500, 500),
            },
            rotation: {
                x: transform.rotation.x,
                y: transform.rotation.y,
                z: transform.rotation.z,
            },
            scale: clamp(transform.scale, 0.05, 50),
        };
        this.suppressEmit = true;
        this.moleculeGroup.position.set(safeTransform.position.x, safeTransform.position.y, safeTransform.position.z);
        this.moleculeGroup.rotation.set(safeTransform.rotation.x, safeTransform.rotation.y, safeTransform.rotation.z);
        this.moleculeGroup.scale.setScalar(safeTransform.scale);
        this.localTransform = { ...safeTransform };
        requestAnimationFrame(() => {
            this.suppressEmit = false;
        });
    }
    resetTransform() {
        this.setTransform({
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0 },
            scale: 1,
        });
    }
    setHighlightedAtoms(atomIds) {
        this.highlightedAtoms = new Set(atomIds);
        this.applyHighlights();
        this.callbacks.onHighlightChange?.(Array.from(this.highlightedAtoms));
    }
    getHighlightedAtoms() {
        return Array.from(this.highlightedAtoms);
    }
    applyHighlights() {
        const highlight = new THREE.Color(HIGHLIGHT_COLOR);
        if (this._activeRenderMode === 'ballstick') {
            this.atomMeshes.forEach((mesh, id) => {
                const mat = mesh.material;
                if (this.highlightedAtoms.has(id)) {
                    mat.emissive = highlight;
                    mat.emissiveIntensity = 0.65;
                }
                else {
                    mat.emissive = new THREE.Color(0x000000);
                    mat.emissiveIntensity = 0;
                }
            });
            return;
        }
        if (this._activeRenderMode === 'instanced') {
            for (const [element, iMesh] of this.instancedMeshes.entries()) {
                const base = this.instancedBaseColors.get(element);
                if (!base || !iMesh.instanceColor)
                    continue;
                const count = iMesh.count;
                const attr = iMesh.instanceColor;
                for (let i = 0; i < count; i++) {
                    attr.setXYZ(i, base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
                }
                for (const atomId of this.highlightedAtoms) {
                    const rec = this.atomToInstance.get(atomId);
                    if (!rec || rec.element !== element)
                        continue;
                    attr.setXYZ(rec.index, highlight.r, highlight.g, highlight.b);
                }
                attr.needsUpdate = true;
            }
            return;
        }
        if (this._activeRenderMode === 'points' && this.pointsMesh && this.pointBaseColors) {
            const colorAttr = this.pointsMesh.geometry.getAttribute('color');
            const base = this.pointBaseColors;
            for (let i = 0; i < colorAttr.count; i++) {
                colorAttr.setXYZ(i, base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
            }
            for (const atomId of this.highlightedAtoms) {
                const pi = this.atomIndexToPointIndex.get(atomId);
                if (pi == null)
                    continue;
                colorAttr.setXYZ(pi, highlight.r, highlight.g, highlight.b);
            }
            colorAttr.needsUpdate = true;
        }
    }
    animate = () => {
        this.animationId = requestAnimationFrame(this.animate);
        const t0 = performance.now();
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
        const t1 = performance.now();
        const ft = t1 - t0;
        this._frameTimes.push(ft);
        if (this._frameTimes.length > 30)
            this._frameTimes.shift();
        if (this._perf.dynamicPixelRatio) {
            const avgFt = this._frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, this._frameTimes.length);
            const targetFPS = 1000 / avgFt;
            const wantDpr = this._isInteracting
                ? Math.max(1, this._basePixelRatio * (targetFPS < 25 ? 0.65 : targetFPS < 40 ? 0.85 : 1))
                : this._basePixelRatio;
            const cur = this.renderer.getPixelRatio();
            if (Math.abs(cur - wantDpr) > 0.08) {
                this.renderer.setPixelRatio(wantDpr);
            }
            if (t1 - this._lastFpsEmit > 800) {
                this.callbacks.onFpsUpdate?.(Math.round(targetFPS));
                this._lastFpsEmit = t1;
            }
        }
    };
    setShowLabels(show) {
        this._showAtomLabels = show;
        if (!show)
            this.hideTooltip();
    }
    getShowLabels() { return this._showAtomLabels; }
    setRenderMode(mode) {
        this._renderMode = mode;
        if (this._currentMolecule) {
            const savedHighlight = Array.from(this.highlightedAtoms);
            const savedTransform = this.getTransform();
            this.loadMolecule(this._currentMolecule);
            this.setTransform(savedTransform);
            if (savedHighlight.length)
                this.setHighlightedAtoms(savedHighlight);
        }
    }
    getActiveRenderMode() { return this._activeRenderMode; }
    setPerformanceOptions(opts) {
        Object.assign(this._perf, opts);
        if (this._currentMolecule) {
            const savedHighlight = Array.from(this.highlightedAtoms);
            const savedTransform = this.getTransform();
            this.loadMolecule(this._currentMolecule);
            this.setTransform(savedTransform);
            if (savedHighlight.length)
                this.setHighlightedAtoms(savedHighlight);
        }
    }
    getPerformanceOptions() { return { ...this._perf }; }
    getCurrentMolecule() { return this._currentMolecule; }
    getAtomInfo(atomId) {
        const atom = this.atomData.get(atomId);
        if (atom)
            return { atom: { ...atom }, position: { ...atom.position } };
        const mesh = this.atomMeshes.get(atomId);
        if (!mesh || !mesh.userData)
            return null;
        return {
            atom: {
                id: atomId,
                element: mesh.userData.element || '?',
                position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
            },
            position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
        };
    }
    getTransform() {
        return { ...this.localTransform };
    }
    fitView() {
        const box = new THREE.Box3().setFromObject(this.atomsGroup);
        if (box.isEmpty())
            return;
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);
        const fov = this.camera.fov * (Math.PI / 180);
        let distance = Math.abs(maxDim / 2 / Math.tan(fov / 2));
        distance *= 2.2;
        this.camera.position.set(0, 0, distance);
        this.camera.near = Math.max(0.1, distance / 100);
        this.camera.far = distance * 20;
        this.camera.updateProjectionMatrix();
        this.controls.target.set(0, 0, 0);
        this.controls.update();
    }
    dispose() {
        cancelAnimationFrame(this.animationId);
        window.removeEventListener('resize', this.handleResize);
        this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
        this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
        this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
        this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerUp);
        this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
        this.clearMolecule();
        this.controls.dispose();
        this.renderer.dispose();
        if (this._labelDiv && this._labelDiv.parentNode) {
            this._labelDiv.parentNode.removeChild(this._labelDiv);
        }
        this.container.removeChild(this.renderer.domElement);
    }
}
//# sourceMappingURL=molecule-renderer.js.map