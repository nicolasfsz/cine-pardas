const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const PORT = 3000;
const POR_FILEIRA = 10;
const MAX_INGRESSOS = 6;
const JWT_SECRET = process.env.JWT_SECRET || "asofjaoifsfpon";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const pool = mysql.createPool({
  host: "localhost",
  port: 3307,
  user: "root",
  password: "root", // troque pela sua senha do MySQL
  database: "cinepolis_clone",
  waitForConnections: true,
  connectionLimit: 10,
});

// ---------- Autenticação ----------
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Faça login para continuar" });
  }
}

async function admin(req, res, next) {
  const [[u]] = await pool.execute("SELECT perfil FROM usuarios WHERE id = ?", [req.user.id]);
  if (!u || u.perfil !== "admin") return res.status(403).json({ error: "Apenas administradores" });
  next();
}

const gerarToken = (u) => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: "7d" });
const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, perfil: u.perfil });

app.post("/api/auth/cadastro", async (req, res) => {
  const nome = String(req.body.nome || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const senha = String(req.body.senha || "");

  if (nome.length < 2) return res.status(400).json({ error: "Informe seu nome" });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "E-mail inválido" });
  if (senha.length < 6) return res.status(400).json({ error: "A senha precisa ter ao menos 6 caracteres" });

  try {
    const hash = await bcrypt.hash(senha, 10);
    const [r] = await pool.execute(
      "INSERT INTO usuarios (nome, email, senha_hash) VALUES (?, ?, ?)",
      [nome, email, hash]
    );
    const usuario = { id: r.insertId, nome, email, perfil: "cliente" };
    res.status(201).json({ token: gerarToken(usuario), usuario });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Este e-mail já está cadastrado" });
    console.error(err);
    res.status(500).json({ error: "Erro ao criar conta" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const senha = String(req.body.senha || "");
  try {
    const [[u]] = await pool.execute("SELECT * FROM usuarios WHERE email = ?", [email]);
    if (!u || !(await bcrypt.compare(senha, u.senha_hash))) {
      return res.status(401).json({ error: "E-mail ou senha incorretos" });
    }
    res.json({ token: gerarToken(u), usuario: publico(u) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao entrar" });
  }
});

app.get("/api/auth/me", auth, async (req, res) => {
  const [[u]] = await pool.execute("SELECT id, nome, email, perfil FROM usuarios WHERE id = ?", [req.user.id]);
  if (!u) return res.status(401).json({ error: "Sessão inválida" });
  res.json({ usuario: u });
});

// ---------- Filmes ----------
function assentoValido(codigo, capacidade) {
  const m = /^([A-Z])(\d{1,2})$/.exec(codigo);
  if (!m) return false;
  const fileira = m[1].charCodeAt(0) - 65;
  const coluna = Number(m[2]);
  if (coluna < 1 || coluna > POR_FILEIRA) return false;
  return fileira * POR_FILEIRA + coluna <= capacidade;
}

app.get("/api/filmes", async (req, res) => {
  try {
    const [rows] = await pool.execute("SELECT * FROM filmes ORDER BY id ASC");
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar filmes no banco" });
  }
});

app.post("/api/filmes", auth, admin, async (req, res) => {
  const { titulo, genero, classificacao, tipo_sala, horario, poster_url, assentos_disponiveis } = req.body;
  if (!titulo || !genero || !horario) {
    return res.status(400).json({ error: "Título, gênero e horário são obrigatórios" });
  }
  const assentos = Math.min(Math.max(Number(assentos_disponiveis) || 50, 1), 260);

  try {
    const [result] = await pool.execute(
      `INSERT INTO filmes (titulo, genero, classificacao, tipo_sala, horario, poster_url, assentos_disponiveis, capacidade)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        titulo, genero, classificacao || "Livre", tipo_sala || "Tradicional", horario,
        poster_url || "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=600",
        assentos, assentos,
      ]
    );
    res.status(201).json({ id: result.insertId, message: "Sessão cadastrada com sucesso!" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao cadastrar filme" });
  }
});

app.get("/api/filmes/:id/assentos", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [[filme]] = await pool.execute("SELECT capacidade FROM filmes WHERE id = ?", [id]);
    if (!filme) return res.status(404).json({ error: "Sessão não encontrada" });
    const [rows] = await pool.execute("SELECT assento FROM reservas WHERE filme_id = ?", [id]);
    res.json({ capacidade: filme.capacidade, porFileira: POR_FILEIRA, ocupados: rows.map((r) => r.assento) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar cadeiras" });
  }
});

app.post("/api/filmes/:id/reservar", auth, async (req, res) => {
  const filmeId = Number(req.params.id);
  const assentos = [...new Set(req.body.assentos || [])];

  if (assentos.length === 0 || assentos.length > MAX_INGRESSOS) {
    return res.status(400).json({ error: `Escolha de 1 a ${MAX_INGRESSOS} cadeiras` });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[filme]] = await conn.execute("SELECT capacidade FROM filmes WHERE id = ? FOR UPDATE", [filmeId]);
    if (!filme) {
      await conn.rollback();
      return res.status(404).json({ error: "Sessão não encontrada" });
    }
    if (!assentos.every((a) => assentoValido(a, filme.capacidade))) {
      await conn.rollback();
      return res.status(400).json({ error: "Cadeira inválida para esta sala" });
    }
    for (const a of assentos) {
      await conn.execute("INSERT INTO reservas (filme_id, assento, usuario_id) VALUES (?, ?, ?)", [filmeId, a, req.user.id]);
    }
    const [result] = await conn.execute(
      `UPDATE filmes SET assentos_disponiveis = assentos_disponiveis - ?
       WHERE id = ? AND assentos_disponiveis >= ?`,
      [assentos.length, filmeId, assentos.length]
    );
    if (result.affectedRows === 0) {
      await conn.rollback();
      return res.status(400).json({ error: "Sessão esgotada" });
    }
    await conn.commit();
    res.json({ message: `Reserva confirmada: ${assentos.join(", ")}` });
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Alguém acabou de reservar uma dessas cadeiras. Escolha outra." });
    }
    console.error(err);
    res.status(500).json({ error: "Erro ao reservar ingresso" });
  } finally {
    conn.release();
  }
});

// Reservas do usuário logado
app.get("/api/minhas-reservas", auth, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.assento, r.criado_em, f.id AS filme_id, f.titulo, f.horario, f.tipo_sala, f.poster_url
       FROM reservas r JOIN filmes f ON f.id = r.filme_id
       WHERE r.usuario_id = ? ORDER BY r.criado_em DESC, r.assento ASC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar suas reservas" });
  }
});

app.listen(PORT, () => console.log(`Servidor rodando em http://localhost:${PORT}`));