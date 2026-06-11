import { MoleculeData, Atom, Bond, Vector3 } from './types.js';

const ELEMENT_COLORS: Record<string, string> = {
  H: '#FFFFFF', C: '#333333', N: '#0000FF', O: '#FF0000',
  F: '#00FF00', Cl: '#00FF00', Br: '#8B0000', I: '#4B0082',
  P: '#FFA500', S: '#FFFF00', B: '#FFB6C1', Li: '#CC80FF',
  Na: '#AB5CF2', K: '#8F40D4', Ca: '#3DFF00', Fe: '#E06633',
  Zn: '#7D80B0', Mg: '#8AFF00', Cu: '#C88033', Mn: '#9C7AC7',
  Al: '#BFA6A6', Si: '#F0C8A0', Au: '#FFD123', Ag: '#C0C0C0',
  Hg: '#B8B8D0', Pb: '#575961',
};

const DEFAULT_COLOR = '#FF1493';
const COVALENT_RADII: Record<string, number> = {
  H: 0.31, C: 0.76, N: 0.71, O: 0.66, F: 0.57,
  Cl: 1.02, Br: 1.20, I: 1.39, P: 1.07, S: 1.05,
  B: 0.84, Li: 1.28, Na: 1.66, K: 2.03, Ca: 1.76,
  Fe: 1.32, Zn: 1.22, Mg: 1.41, Cu: 1.32, Mn: 1.39,
  Al: 1.26, Si: 1.11, Au: 1.36, Ag: 1.45, Hg: 1.32,
  Pb: 1.46,
};

export function validatePDB(content: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const lines = content.split('\n');

  if (lines.length < 2) {
    errors.push('文件内容过短，不符合PDB格式');
    return { valid: false, errors };
  }

  let hasAtom = false;
  const atomLinePattern = /^(ATOM|HETATM)\s+\d+/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (atomLinePattern.test(line)) {
      hasAtom = true;
      if (line.length < 54) {
        errors.push(`第 ${i + 1} 行: ATOM/HETATM 记录长度不足`);
      }
    }
  }

  if (!hasAtom) {
    errors.push('未找到任何 ATOM 或 HETATM 记录');
  }

  return { valid: errors.length === 0, errors };
}

export function parsePDB(content: string, name: string = 'Unknown'): MoleculeData {
  const lines = content.split('\n');
  const atoms: Atom[] = [];
  const atomIdMap = new Map<number, number>();
  let atomIndex = 0;

  for (const line of lines) {
    if (line.startsWith('ATOM') || line.startsWith('HETATM')) {
      try {
        const serial = parseInt(line.slice(6, 11).trim(), 10);
        const elementRaw = line.slice(76, 78).trim() || line.slice(12, 16).trim().replace(/\d/g, '').slice(0, 1);
        const element = elementRaw.toUpperCase();
        const x = parseFloat(line.slice(30, 38).trim());
        const y = parseFloat(line.slice(38, 46).trim());
        const z = parseFloat(line.slice(46, 54).trim());

        if (isNaN(x) || isNaN(y) || isNaN(z)) continue;

        const chainId = line.slice(21, 22).trim() || undefined;
        const residueName = line.slice(17, 20).trim() || undefined;
        const residueNumberStr = line.slice(22, 26).trim();
        const residueNumber = residueNumberStr ? parseInt(residueNumberStr, 10) : undefined;

        atomIdMap.set(serial, atomIndex);
        atoms.push({
          id: atomIndex,
          element,
          position: { x, y, z },
          chainId,
          residueName,
          residueNumber: isNaN(residueNumber!) ? undefined : residueNumber,
        });
        atomIndex++;
      } catch (e) {
        continue;
      }
    }
  }

  const bonds = inferBonds(atoms);

  return { name, atoms, bonds };
}

function inferBonds(atoms: Atom[]): Bond[] {
  const bonds: Bond[] = [];
  const threshold = 1.8;

  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      const a = atoms[i];
      const b = atoms[j];

      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const dz = b.position.z - a.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      const r1 = COVALENT_RADII[a.element] || 0.77;
      const r2 = COVALENT_RADII[b.element] || 0.77;
      const maxDist = (r1 + r2) * 1.3;

      if (dist < Math.min(maxDist, threshold)) {
        let order = 1;
        if (dist < (r1 + r2) * 0.95) order = 2;
        if (dist < (r1 + r2) * 0.85) order = 3;

        bonds.push({ atom1: i, atom2: j, order });
      }
    }
  }

  return bonds;
}

export function getElementColor(element: string): string {
  return ELEMENT_COLORS[element.toUpperCase()] || DEFAULT_COLOR;
}

export function moleculeToJSON(molecule: MoleculeData): string {
  return JSON.stringify(molecule);
}

export function centerMolecule(molecule: MoleculeData): MoleculeData {
  if (molecule.atoms.length === 0) return molecule;

  let cx = 0, cy = 0, cz = 0;
  for (const atom of molecule.atoms) {
    cx += atom.position.x;
    cy += atom.position.y;
    cz += atom.position.z;
  }
  cx /= molecule.atoms.length;
  cy /= molecule.atoms.length;
  cz /= molecule.atoms.length;

  return {
    ...molecule,
    atoms: molecule.atoms.map(a => ({
      ...a,
      position: {
        x: a.position.x - cx,
        y: a.position.y - cy,
        z: a.position.z - cz,
      } as Vector3,
    })),
  };
}
