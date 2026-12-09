const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Configuração da conexão com o MySQL
const dbConfig = {
  host: "localhost",
  port: "3307",
  user: "root",
  password: "root", // troque pela sua senha do MySQL
  database: "cinepolis_clone",
};

// Listar filmes em cartaz
app.get("/api/filmes", async (req, res) => {
  try {
    const conn = await mysql.createConnection(dbConfig);
    const [rows] = await conn.execute("SELECT * FROM filmes ORDER BY id ASC");
    await conn.end();
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao buscar filmes no banco" });
  }
});

// Cadastrar novo filme/sessão (útil para testar o back-end)
app.post("/api/filmes", async (req, res) => {
  const { titulo, genero, classificacao, tipo_sala, horario, poster_url, assentos_disponiveis } = req.body;

  if (!titulo || !genero || !horario) {
    return res.status(400).json({ error: "Título, gênero e horário são obrigatórios" });
  }

  try {
    const conn = await mysql.createConnection(dbConfig);
    const [result] = await conn.execute(
      `INSERT INTO filmes (titulo, genero, classificacao, tipo_sala, horario, poster_url, assentos_disponiveis)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        titulo,
        genero,
        classificacao || "Livre",
        tipo_sala || "Tradicional",
        horario,
        poster_url || "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=600",
        Number(assentos_disponiveis) || 50,
      ]
    );
    await conn.end();
    res.status(201).json({ id: result.insertId, message: "Filme cadastrado com sucesso!" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao cadastrar filme" });
  }
});

// Reservar 1 ingresso (diminui assentos no MySQL)
app.post("/api/filmes/:id/reservar", async (req, res) => {
  const filmeId = Number(req.params.id);

  try {
    const conn = await mysql.createConnection(dbConfig);
    const [result] = await conn.execute(
      `UPDATE filmes
       SET assentos_disponiveis = assentos_disponiveis - 1
       WHERE id = ? AND assentos_disponiveis > 0`,
      [filmeId]
    );
    await conn.end();

    if (result.affectedRows === 0) {
      return res.status(400).json({ error: "Sessão esgotada ou filme não encontrado" });
    }

    res.json({ message: "Ingresso reservado!" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erro ao reservar ingresso" });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});