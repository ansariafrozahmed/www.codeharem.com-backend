const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../config/dbConnect");
const authenticate = require("../middleware");

const app = express();
app.use(express.json());

require("dotenv").config();

const JWT_SECRET = process.env.JWT_SECRET;
// const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;

const generateUniqueUsername = async (email) => {
  let baseUsername = email.split("@")[0]; // Extract before '@'

  // Replace special characters with `_` and convert to lowercase
  baseUsername = baseUsername.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();

  let username = baseUsername;
  let counter = 1;

  while (true) {
    const userCheck = await pool.query(
      "SELECT 1 FROM users WHERE username = $1",
      [username]
    );

    if (userCheck.rows.length === 0) break;

    username = `${baseUsername}_${counter}`;
    counter++;
  }

  return username;
};

// Function to generate JWT tokens
const generateTokens = (userId) => {
  const accessToken = jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: "1d" });
  // const refreshToken = jwt.sign({ userId }, JWT_REFRESH_SECRET, {
  //   expiresIn: "7d",
  // });

  return { accessToken };
};

app.post("/validateUser", authenticate, async (req, res) => {
  try {
    // Get userId from authentication middleware
    const userId = req.userId;

    // Fetch user data from the database
    const userQuery = await pool.query(
      "SELECT * FROM users WHERE user_id = $1 AND isBlocked = false",
      [userId]
    );

    if (userQuery.rows.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    user = userQuery.rows[0];

    // Return user data
    return res.status(200).json({
      user: {
        id: user.user_id,
        uid: user.uid,
        name: user.user_name,
        email: user.user_email,
        username: user.username,
        profile: user.user_profile,
        phone: user.user_phone,
        created_at: user.created_at,
        last_login: user.last_login,
      },
    });
  } catch (error) {
    console.error("Error fetching user:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/userSignupSignin", async (req, res) => {
  try {
    const { email, name, profile, phone, uid, timeStamp } = req.body;

    if (!email || !uid || !timeStamp) {
      return res
        .status(400)
        .json({ error: "Email, uid, and timestamp are required" });
    }

    let user;
    const existingUser = await pool.query(
      "SELECT * FROM users WHERE uid = $1 AND isBlocked = false",
      [uid]
    );

    if (existingUser.rows.length > 0) {
      // User exists, update details
      user = existingUser.rows[0];

      await pool.query(
        "UPDATE users SET user_name = $1, user_profile = $2, user_phone = $3, last_login = $4 WHERE uid = $5",
        [name, profile, phone, timeStamp, uid]
      );
    } else {
      // New user, generate unique username
      const username = await generateUniqueUsername(email);

      const newUser = await pool.query(
        "INSERT INTO users (uid, user_name, user_email, user_profile, username, user_phone, created_at, last_login) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *",
        [uid, name, email, profile, username, phone, timeStamp, timeStamp]
      );

      user = newUser.rows[0];
    }

    // Generate JWT tokens
    const tokens = generateTokens(user.user_id);

    res.status(200).json({
      message: "User processed successfully",
      user: {
        id: user.user_id,
        uid: user.uid,
        name: user.user_name,
        email: user.user_email,
        username: user.username,
        profile: user.user_profile,
        phone: user.user_phone,
        created_at: user.created_at,
        last_login: user.last_login,
      },
      tokens,
    });
  } catch (error) {
    console.error("Error saving user:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.get("/getAllUsers", async (req, res) => {
  try {
    const userQuery = await pool.query("SELECT * FROM users");

    if (userQuery.rows.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }
    return res.status(200).json(userQuery.rows);
  } catch (error) {
    res.status(500).json({ error: `Internal Server Error ${error}` });
  }
});

app.get("/getUserData/:username", async (req, res) => {
  try {
    const { username } = req.params;
    const userQuery = await pool.query(
      "SELECT * FROM users WHERE username = $1 AND isBlocked = false",
      [username]
    );

    if (userQuery.rows.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    user = userQuery.rows[0];

    // Return user data
    return res.status(200).json({
      id: user.user_id,
      uid: user.uid,
      name: user.user_name,
      email: user.user_email,
      username: user.username,
      profile: user.user_profile,
      phone: user.user_phone,
      created_at: user.created_at,
      last_login: user.last_login,
    });
  } catch (error) {
    res.status(500).json({ error: `Internal Server Error ${error}` });
  }
});

module.exports = app;
