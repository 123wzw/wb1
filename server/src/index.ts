import express from 'express';
import http from 'http';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { setupSocketIO, broadcastMoleculeUpdate } from './socket-handler.js';
import { validatePDB, parsePDB, centerMolecule } from './pdb-parser.js';
import { roomManager } from './room-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
const CLIENT_DIST = path.join(__dirname, '../../client/dist');

const app = express();
const httpServer = http.createServer(app);
const io = setupSocketIO(httpServer);

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.originalname.toLowerCase().endsWith('.pdb') || file.mimetype === 'chemical/x-pdb') {
      cb(null, true);
    } else {
      cb(new Error('仅支持 .pdb 格式文件'));
    }
  },
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.post('/api/upload', upload.single('file'), (req, res) => {
  try {
    const { roomId } = req.body;
    if (!roomId || !roomManager.hasRoom(roomId)) {
      return res.status(400).json({ success: false, error: '房间不存在' });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, error: '未上传文件' });
    }

    const content = req.file.buffer.toString('utf-8');
    const validation = validatePDB(content);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        error: 'PDB格式校验失败',
        details: validation.errors,
      });
    }

    let molecule = parsePDB(content, req.file.originalname.replace(/\.pdb$/i, ''));
    molecule = centerMolecule(molecule);

    const ok = broadcastMoleculeUpdate(io, roomId, content, molecule.name);
    if (!ok) {
      return res.status(500).json({ success: false, error: '广播分子数据失败' });
    }

    res.json({
      success: true,
      molecule: {
        name: molecule.name,
        atomCount: molecule.atoms.length,
        bondCount: molecule.bonds.length,
      },
    });
  } catch (err: any) {
    console.error('[upload] 错误:', err);
    res.status(500).json({ success: false, error: err.message || '上传处理失败' });
  }
});

app.post('/api/validate', upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: '未上传文件' });
    }

    const content = req.file.buffer.toString('utf-8');
    const validation = validatePDB(content);

    if (!validation.valid) {
      return res.json({ valid: false, errors: validation.errors });
    }

    const molecule = parsePDB(content, req.file.originalname);
    res.json({
      valid: true,
      molecule: {
        name: molecule.name,
        atomCount: molecule.atoms.length,
        bondCount: molecule.bonds.length,
        elements: Array.from(new Set(molecule.atoms.map(a => a.element))),
      },
    });
  } catch (err: any) {
    res.status(500).json({ valid: false, errors: [err.message || '校验失败'] });
  }
});

app.get('/api/room/:roomId', (req, res) => {
  const room = roomManager.getRoom(req.params.roomId);
  if (!room) {
    return res.status(404).json({ exists: false });
  }

  res.json({
    exists: true,
    id: room.id,
    name: room.name,
    userCount: room.users.size,
    hasMolecule: !!room.molecule,
    moleculeName: room.molecule?.name,
  });
});

app.post('/api/room', (_req, res) => {
  const roomId = roomManager.createRoom();
  res.json({ roomId });
});

app.get('/api/sample/:name', (req, res) => {
  const samples: Record<string, string> = {
    caffeine: 'HEADER    CAFFEINE                              01-JAN-24   XXX\nTITLE     CAFFEINE MOLECULE\nATOM      1  N1  CAF A   1      -0.525  -0.170   0.003  1.00  0.00           N\nATOM      2  C6  CAF A   1      -1.897  -0.088  -0.049  1.00  0.00           C\nATOM      3  C5  CAF A   1      -2.527   1.119  -0.050  1.00  0.00           C\nATOM      4  N7  CAF A   1      -1.886   2.339   0.010  1.00  0.00           N\nATOM      5  C8  CAF A   1      -0.524   2.302   0.060  1.00  0.00           C\nATOM      6  N9  CAF A   1       0.177   1.037   0.058  1.00  0.00           N\nATOM      7  C4  CAF A   1      -0.512   0.017  -0.002  1.00  0.00           C\nATOM      8  C2  CAF A   1       1.659   1.012   0.123  1.00  0.00           C\nATOM      9  N3  CAF A   1       2.375  -0.059   0.125  1.00  0.00           N\nATOM     10  C10 CAF A   1       0.300  -1.375   0.005  1.00  0.00           C\nATOM     11  O11 CAF A   1      -2.634  -1.126  -0.108  1.00  0.00           O\nATOM     12  O13 CAF A   1       1.985  -1.206   0.183  1.00  0.00           O\nATOM     13  C14 CAF A   1      -2.612   3.589   0.011  1.00  0.00           C\nATOM     14  C15 CAF A   1       0.195   3.507   0.127  1.00  0.00           C\nATOM     15  C16 CAF A   1       3.840   0.007   0.189  1.00  0.00           C\nTER\nEND\n',
    ethanol: 'HEADER    ETHANOL                               01-JAN-24   XXX\nTITLE     ETHANOL MOLECULE\nATOM      1  C1  ETH A   1      -0.740  -0.020   0.010  1.00  0.00           C\nATOM      2  C2  ETH A   1       0.760   0.020  -0.010  1.00  0.00           C\nATOM      3  O1  ETH A   1       1.280  -1.260   0.110  1.00  0.00           O\nATOM      4  H1  ETH A   1      -1.140   0.500  -0.880  1.00  0.00           H\nATOM      5  H2  ETH A   1      -1.110  -1.060   0.070  1.00  0.00           H\nATOM      6  H3  ETH A   1      -1.080   0.470   0.920  1.00  0.00           H\nATOM      7  H4  ETH A   1       1.150   0.720  -0.760  1.00  0.00           H\nATOM      8  H5  ETH A   1       1.110   0.410   0.960  1.00  0.00           H\nATOM      9  H6  ETH A   1       2.200  -1.260   0.080  1.00  0.00           H\nTER\nEND\n',
    water: 'HEADER    WATER                                 01-JAN-24   XXX\nTITLE     WATER MOLECULE\nATOM      1  O   HOH A   1       0.000   0.000   0.117  1.00  0.00           O\nATOM      2  H1  HOH A   1       0.000   0.757  -0.469  1.00  0.00           H\nATOM      3  H2  HOH A   1       0.000  -0.757  -0.469  1.00  0.00           H\nTER\nEND\n',
  };

  const name = req.params.name.toLowerCase();
  const sample = samples[name];
  if (!sample) {
    return res.status(404).json({ error: '示例分子不存在' });
  }

  res.setHeader('Content-Type', 'chemical/x-pdb');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.pdb"`);
  res.send(sample);
});

app.get('/api/samples', (_req, res) => {
  res.json({
    samples: [
      { id: 'caffeine', name: '咖啡因 (Caffeine)', atoms: 15, description: '常见生物碱' },
      { id: 'ethanol', name: '乙醇 (Ethanol)', atoms: 9, description: '酒精分子' },
      { id: 'water', name: '水 (Water)', atoms: 3, description: '基础水分子' },
    ],
  });
});

app.use(express.static(CLIENT_DIST));
app.get('*', (_req, res) => {
  res.sendFile(path.join(CLIENT_DIST, 'index.html'));
});

httpServer.listen(PORT, () => {
  console.log(`\n🚀 3D分子协作服务器已启动`);
  console.log(`📍 HTTP:  http://localhost:${PORT}`);
  console.log(`🔌 WS:    ws://localhost:${PORT}`);
  console.log(`\n可用示例分子: 咖啡因 / 乙醇 / 水`);
});
