const express = require("express");
const pool = require("../config/dbConnect");

const app = express();
app.use(express.json());

app.get("/getBlogs", async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit) || 10, 1);
    const status = req.query.status;
    const offset = (page - 1) * limit;

    let baseQuery = "SELECT * FROM blogs";
    let countQuery = "SELECT COUNT(*) FROM blogs";
    const queryParams = [];
    const countParams = [];

    if (status !== undefined) {
      baseQuery += " WHERE status = 'published'";
      countQuery += " WHERE status = 'published'";
    }

    baseQuery += " ORDER BY created_at DESC LIMIT $1 OFFSET $2";
    queryParams.push(limit, offset);

    // Get total blog count
    const countResult = await pool.query(countQuery, countParams);
    const totalBlogs = parseInt(countResult.rows[0].count, 10);
    const totalPages = Math.ceil(totalBlogs / limit);

    // Fetch paginated blog data
    const blogResult = await pool.query(baseQuery, queryParams);

    return res.status(200).json({
      data: blogResult.rows,
      pagination: {
        totalBlogs,
        totalPages,
        currentPage: page,
        perPage: limit,
      },
    });
  } catch (error) {
    console.error("Error fetching blogs:", error.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
});

app.get("/getBlogDetails/:slug", async (req, res) => {
  try {
    const { slug } = req.params;

    // Validate slug
    if (!slug || typeof slug !== "string" || slug.trim() === "") {
      return res
        .status(400)
        .json({ message: "Invalid or missing slug parameter." });
    }

    // Query the database
    const query = "SELECT * FROM blogs WHERE slug = $1 ";
    const result = await pool.query(query, [slug]);

    // If no blog is found
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Blog not found." });
    }

    // Return single blog object
    return res.status(200).send(result.rows[0]);
  } catch (error) {
    console.error("Error fetching blog details:", error.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
});

module.exports = app;
