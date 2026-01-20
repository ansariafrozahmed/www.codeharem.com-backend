const express = require("express");
const pool = require("../config/dbConnect");
const app = express();
const slugify = require("slugify");
const B2 = require("backblaze-b2");
const { chromium } = require("playwright-chromium");

// Configure Backblaze B2 client
const b2Client = new B2({
  applicationKeyId: process.env.BACKBLAZE_KEY_ID,
  applicationKey: process.env.BACKBLAZE_APP_KEY,
});

async function generateThumbnail(codeData, slug) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const outputTemplate = `
    <html>
      <head>
        ${codeData.head}
        ${codeData.stylesheets.map(
          (css) => `<link rel="stylesheet" href="${css}" />`
        )}
        <style>${codeData.css}</style>
      </head>
      <body>
      ${codeData.html}
      ${codeData.scripts.map((js) => `<script src="${js}"></script>`)}
      <script>${codeData.js}</script></body>
    </html>`;

  await page.setContent(outputTemplate);
  await page.setViewportSize({ width: 1050, height: 800 });

  // Capture a screenshot
  const screenshotBuffer = await page.screenshot({ type: "png" });
  await browser.close();

  return await uploadToB2(screenshotBuffer, slug);
}

async function uploadToB2(screenshotBuffer, slug) {
  const thumbnailFilename = `thumbnails/${slug}.png`;
  const bucketName = process.env.BACKBLAZE_BUCKET_NAME;

  try {
    await b2Client.authorize();

    const uploadUrlResponse = await b2Client.getUploadUrl({
      bucketId: process.env.BACKBLAZE_BUCKET_ID,
    });

    await b2Client.uploadFile({
      uploadUrl: uploadUrlResponse.data.uploadUrl,
      uploadAuthToken: uploadUrlResponse.data.authorizationToken,
      fileName: thumbnailFilename,
      data: screenshotBuffer,
      mime: "image/png",
    });

    // Cloudflare CDN URL for caching
    return `https://thumbnails.codeharem.com/file/${bucketName}/${thumbnailFilename}`;
  } catch (error) {
    console.error("Error uploading to Backblaze B2:", error);
    throw error;
  }
}

app.post("/addComponent", async (req, res) => {
  try {
    const { user_id, status, title, category, codeData, timeStamp, user_name } =
      req.body;

    if (!user_id || !title || !category || !codeData || !user_name) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    let slug = slugify(title, { lower: true, strict: true });
    let counter = 1;
    let uniqueSlug = slug;
    while (true) {
      const slugCheck = await pool.query(
        "SELECT comp_slug FROM components WHERE comp_slug = $1",
        [uniqueSlug]
      );

      if (slugCheck.rows.length === 0) break;
      uniqueSlug = `${slug}-${counter++}`;
    }

    const thumbnailUrl = await generateThumbnail(codeData, uniqueSlug);

    const result = await pool.query(
      `INSERT INTO components 
        (comp_title, comp_slug, user_id, comp_status, comp_likes, comp_category, code, created_at, updated_at, user_name, comp_thumbnail) 
       VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $7, $8, $9) 
       RETURNING *`,
      [
        title,
        uniqueSlug,
        user_id,
        status,
        category,
        codeData,
        timeStamp,
        user_name,
        thumbnailUrl,
      ]
    );

    return res.status(201).json({
      message: "Component added successfully",
      component: result.rows[0],
    });
  } catch (error) {
    console.error("Error adding component:", error);
    return res.status(500).json({ error: `Internal Server Error : ${error}` });
  }
});

app.get("/getAllCategories", async (req, res) => {
  try {
    const query = `
      SELECT 
        cc.id, cc.svg, cc.name, cc.slug, cc.created_at, cc.updated_at, 
        COUNT(CASE WHEN c.comp_status = 'approved' THEN c.comp_id END) AS component_count
      FROM component_categories cc
      LEFT JOIN components c 
      ON cc.slug = c.comp_category
      GROUP BY cc.id, cc.svg, cc.name, cc.slug, cc.created_at, cc.updated_at
      ORDER BY cc.id;
    `;

    const result = await pool.query(query);
    return res.status(200).json({ status: 200, categories: result.rows });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

app.get("/getComponents/:categoryName?", async (req, res) => {
  try {
    const { categoryName } = req.params;
    const { page = "1", limit = "10", status } = req.query;

    // Convert query parameters to numbers safely
    const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
    const limitNumber = Math.max(parseInt(limit, 10) || 10, 1);
    const offset = (pageNumber - 1) * limitNumber;

    // Validate status if provided
    const validStatuses = ["approved", "pending", "draft", "rejected"];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: "Invalid status value" });
    }

    // Parameterized query setup
    let query = `SELECT * FROM components`;
    let countQuery = `SELECT COUNT(*) FROM components`;
    const queryParams = [];
    const countParams = [];
    let whereClauses = [];

    // Apply status filter only if provided
    if (status) {
      whereClauses.push(`comp_status = $${queryParams.length + 1}`);
      queryParams.push(status);
      countParams.push(status);
    }

    // Apply category filter if provided
    if (categoryName) {
      whereClauses.push(`comp_category = $${queryParams.length + 1}`);
      queryParams.push(categoryName);
      countParams.push(categoryName);
    }

    // Append WHERE clause if any conditions exist
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(" AND ");
      countQuery += ` WHERE ` + whereClauses.join(" AND ");
    }

    // Append order, limit, and offset
    query += ` ORDER BY created_at DESC LIMIT $${
      queryParams.length + 1
    } OFFSET $${queryParams.length + 2}`;
    queryParams.push(limitNumber, offset);

    // Fetch data
    const result = await pool.query(query, queryParams);
    const countResult = await pool.query(countQuery, countParams);
    const totalRecords = parseInt(countResult.rows[0].count, 10);
    const totalPages = Math.ceil(totalRecords / limitNumber);

    return res.status(200).json({
      components: result.rows,
      pagination: {
        totalRecords,
        totalPages,
        currentPage: pageNumber,
        pageSize: limitNumber,
      },
    });
  } catch (error) {
    console.error("Error fetching components:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/updateComponentStatus", async (req, res) => {
  try {
    const { id, title, status } = req.body;

    if (!id || !title || status === undefined) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const result = await pool.query(
      `UPDATE components 
       SET comp_status = $1 
       WHERE comp_id = $2 AND comp_title = $3 
       RETURNING *`,
      [status, id, title]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Component not found" });
    }

    return res.status(200).json({
      message: "Component updated successfully",
      data: result.rows[0],
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/addUpdateDeleteCategory", async (req, res) => {
  try {
    const { id, svg, title, slug, operation, timeStamp } = req.body;

    if (!operation) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid operation" });
    }

    if (operation === "add") {
      const query = `INSERT INTO component_categories (svg, name, slug, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $4)`;
      const values = [svg, title, slug, timeStamp];
      await pool.query(query, values);
    }

    if (operation === "update") {
      if (!id) {
        return res
          .status(400)
          .json({ success: false, error: "ID is required for update" });
      }
      const query = `UPDATE component_categories
                     SET svg = $1, name = $2, slug = $3, updated_at = $4
                     WHERE id = $5`;
      const values = [svg, title, slug, timeStamp, id];
      const result = await pool.query(query, values);
      if (result.rowCount === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Category not found" });
      }
    }

    if (operation === "delete") {
      if (!id) {
        return res
          .status(400)
          .json({ success: false, error: "ID is required for delete" });
      }
      const query = `DELETE FROM component_categories WHERE id = $1`;
      const values = [id];
      const result = await pool.query(query, values);
      if (result.rowCount === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Category not found" });
      }
    }

    // Fetch all categories after the operation with component count
    const allCategoriesQuery = `
      SELECT cc.id, cc.svg, cc.name, cc.slug, cc.created_at, cc.updated_at, 
             COUNT(c.comp_id) AS component_count
      FROM component_categories cc
      LEFT JOIN components c 
      ON cc.slug = c.comp_category
      GROUP BY cc.id, cc.svg, cc.name, cc.slug, cc.created_at, cc.updated_at
      ORDER BY cc.created_at DESC;
    `;
    const allCategoriesResult = await pool.query(allCategoriesQuery);

    return res.json({ success: true, categories: allCategoriesResult.rows });
  } catch (error) {
    console.error("Error:", error);
    return res
      .status(500)
      .json({ success: false, error: "Internal Server Error" });
  }
});

app.get("/getComponentDetails/:slug", async (req, res) => {
  try {
    const { slug } = req.params;

    if (!slug) {
      return res
        .status(400)
        .json({ success: false, error: "Slug is required" });
    }

    const getQuery = `SELECT * FROM components WHERE comp_slug = $1`;
    const result = await pool.query(getQuery, [slug]);

    if (result.rowCount === 0) {
      return res
        .status(404)
        .json({ success: false, error: "Component not found" });
    }

    // GET USER DATA
    const getUserData = `SELECT * FROM users WHERE user_id = $1`;
    const userData = await pool.query(getUserData, [result.rows[0].user_id]);

    return res.status(200).json({
      success: true,
      data: { ...result.rows[0], ...userData.rows[0] },
    });
  } catch (error) {
    console.error("Error fetching component details:", error);
    return res
      .status(500)
      .json({ success: false, error: "Internal Server Error" });
  }
});

app.get("/getAllComponentsSlug", async (req, res) => {
  try {
    const query = `SELECT comp_slug FROM components`;
    const result = await pool.query(query);
    return res.status(200).json({ slugs: result.rows });
  } catch (error) {
    res.status(500).json({ error: `Internal Server Error ${error}` });
  }
});

app.post("/toggleFeaturing", async (req, res) => {
  try {
    const { currentStatus, currentCompId } = req.body;

    // Validate inputs
    if (typeof currentStatus !== "boolean" || !currentCompId) {
      return res.status(400).json({ message: "Invalid input data!" });
    }

    // Toggle the featuring status
    const query = `UPDATE components SET featuring = $1 WHERE comp_id = $2 RETURNING *`;
    const values = [!currentStatus, currentCompId];

    const result = await pool.query(query, values);

    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Component not found!" });
    }

    res.json({
      message: "Featuring status updated successfully!",
      data: result.rows[0],
    });
  } catch (error) {
    console.error("Internal Server Error:", error);
    res
      .status(500)
      .json({ message: "Internal Server Error", error: error.message });
  }
});

app.get("/getFeaturingComps", async (req, res) => {
  try {
    const query = `SELECT * FROM components WHERE comp_status = $1 AND featuring = $2`;
    const values = ["approved", true];

    const result = await pool.query(query, values);

    return res.json(result.rows);
  } catch (error) {
    console.error("Internal Server Error:", error);
    return res
      .status(500)
      .json({ message: `Internal Server Error: ${error.message}` });
  }
});

app.get("/getComponentsWithSearchAndPagination", async (req, res) => {
  try {
    const { searchText = "", page = 1, limit = 12 } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const hasSearch = searchText.trim() !== "";

    let dbQuery, countQuery, params;

    if (hasSearch) {
      // Search mode
      const searchPattern = `%${searchText.trim()}%`;
      dbQuery = `
        SELECT * FROM components
        WHERE comp_title ILIKE $1
        ORDER BY created_at DESC
        LIMIT $2 OFFSET $3
      `;
      countQuery = `
        SELECT COUNT(*) FROM components
        WHERE comp_title ILIKE $1
      `;
      params = [searchPattern, limit, offset];
    } else {
      // No search, fetch all
      dbQuery = `
        SELECT * FROM components
        ORDER BY created_at DESC
        LIMIT $1 OFFSET $2
      `;
      countQuery = `
        SELECT COUNT(*) FROM components
      `;
      params = [limit, offset];
    }

    const result = await pool.query(dbQuery, params);

    const countResult = hasSearch
      ? await pool.query(countQuery, [`%${searchText.trim()}%`])
      : await pool.query(countQuery);

    const total = parseInt(countResult.rows[0].count);

    return res.status(200).json({
      message: "Success",
      data: result.rows,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Internal Server Error", error);
    return res.status(500).send("Internal Server Error");
  }
});

module.exports = app;
