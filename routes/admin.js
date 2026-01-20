const express = require("express");
const pool = require("../config/dbConnect");
const authenticate = require("../middleware");
const multer = require("multer");
const B2 = require("backblaze-b2");
const upload = multer();
const jwt = require("jsonwebtoken");
const app = express();
const bcrypt = require("bcryptjs");

const JWT_SECRET = process.env.JWT_SECRET;

// Configure Backblaze B2 client
const b2Client = new B2({
  applicationKeyId: process.env.BACKBLAZE_KEY_ID,
  applicationKey: process.env.BACKBLAZE_APP_KEY,
});

// Helper function to delete from backblaze B2
async function deleteFileFromB2(slug) {
  const blogFileName = `blogs/${slug}.webp`;

  try {
    await b2Client.authorize();

    const listResponse = await b2Client.listFileNames({
      bucketId: process.env.BACKBLAZE_BUCKET_ID,
      prefix: blogFileName,
      maxFileCount: 1,
    });

    const file = listResponse.data.files[0];
    if (!file) {
      console.warn(`No file found in B2 for slug: ${slug}`);
      return;
    }

    await b2Client.deleteFileVersion({
      fileId: file.fileId,
      fileName: blogFileName,
    });

    console.log(`Deleted image from B2: ${blogFileName}`);
  } catch (error) {
    console.error(`Failed to delete image for ${slug}:`, error.message);
  }
}

// Helper function to upload to Backblaze B2
async function uploadToB2(screenshotBuffer, slug) {
  const blogFileName = `blogs/${slug}.webp`;
  const bucketName = process.env.BACKBLAZE_BUCKET_NAME;

  try {
    await b2Client.authorize();

    const uploadUrlResponse = await b2Client.getUploadUrl({
      bucketId: process.env.BACKBLAZE_BUCKET_ID,
    });

    await b2Client.uploadFile({
      uploadUrl: uploadUrlResponse.data.uploadUrl,
      uploadAuthToken: uploadUrlResponse.data.authorizationToken,
      fileName: blogFileName,
      data: screenshotBuffer,
      mime: "image/png",
    });

    // Return Cloudflare CDN URL for caching
    return `https://thumbnails.codeharem.com/file/${bucketName}/${blogFileName}`;
  } catch (error) {
    console.error("Error uploading to Backblaze B2:", error);
    throw new Error("Error uploading to Backblaze B2");
  }
}

async function generateUniqueSlug(baseSlug) {
  let slug = baseSlug;
  let suffix = 1;

  // Check for existing slug
  let result = await pool.query("SELECT slug FROM blogs WHERE slug = $1", [
    slug,
  ]);

  // Loop until unique
  while (result.rows.length > 0) {
    slug = `${baseSlug}-${suffix}`;
    suffix++;
    result = await pool.query("SELECT slug FROM blogs WHERE slug = $1", [slug]);
  }

  return slug;
}

// Helper function to construct the query and values
async function constructQuery(blogId, values) {
  const actualBlogId = blogId === "null" ? null : blogId;

  // Ensure unique slug only on insert
  let finalSlug = values.blog_slug;
  if (!actualBlogId) {
    finalSlug = await generateUniqueSlug(values.blog_slug);
  }

  if (actualBlogId) {
    // Update
    return {
      query: `
        UPDATE blogs 
        SET title = $1, slug = $2, description = $3, meta_title = $4, 
            meta_description = $5, tags = $6::jsonb, category = $7::jsonb, featured_image = $8, 
            status = $9, updated_at = $10, fi_alt_text = $11
        WHERE id = $12
        RETURNING *;
      `,
      values: [
        values.blog_title,
        finalSlug,
        values.blog_description,
        values.meta_title,
        values.meta_description,
        values.tags,
        values.category,
        values.featured_image_url,
        values.blog_status,
        values.timestamp,
        values.fi_alt_text,
        actualBlogId,
      ],
    };
  } else {
    // Insert
    return {
      query: `
        INSERT INTO blogs (title, slug, description, meta_title, meta_description, tags, category, featured_image, status, created_at, updated_at,fi_alt_text)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10,$11,$12)
        RETURNING *;
      `,
      values: [
        values.blog_title,
        finalSlug,
        values.blog_description,
        values.meta_title,
        values.meta_description,
        values.tags,
        values.category,
        values.featured_image_url,
        values.blog_status,
        values.timestamp,
        values.timestamp,
        values.fi_alt_text,
      ],
    };
  }
}

app.post("/dbUpdate", authenticate, async (req, res) => {
  const { query, secretKey } = req.body;

  const validSecretKey = process.env.SECRET_KEY;
  try {
    if (secretKey !== validSecretKey) {
      return res.status(403).json({ message: "Invalid secret key" });
    }
    const result = await pool.query(query);
    return res.status(200).json({
      message: "Query executed successfully",
      result: result.rows || result,
    });
  } catch (error) {
    console.error("Error executing query:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/validateAdmin", authenticate, async (req, res) => {
  try {
    // Get adminId from authentication middleware
    const adminId = req.userId;

    // Fetch admin data from the database
    const adminQuery = await pool.query(
      "SELECT * FROM admins WHERE admin_id = $1",
      [adminId]
    );

    if (adminQuery.rows.length === 0) {
      return res.status(404).json({ error: "Admin not found" });
    }

    const admin = adminQuery.rows[0];

    // Return user data
    return res.status(200).json({
      user: {
        id: admin.admin_id,
        name: admin.name,
        email: admin.email,
      },
    });
  } catch (error) {
    console.error("Error fetching user:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/adminLogin", async (req, res) => {
  const { email, password } = req.body;

  try {
    if (!email || !password) {
      return res.status(400).json({ message: "Please enter all fields" });
    }

    const adminQuery = await pool.query(
      "SELECT * FROM admins WHERE email = $1",
      [email]
    );
    const admin = adminQuery.rows[0];

    if (!admin) {
      return res.status(401).json({ message: "Invalid email" });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Invalid password" });
    }

    const token = jwt.sign({ id: admin.admin_id }, JWT_SECRET, {
      expiresIn: "1d",
    });

    const dataToSend = {
      id: admin.admin_id,
      email: admin.email,
      name: admin.name,
    };

    return res.json({
      message: "Login successful",
      admin: dataToSend,
      accessToken: token,
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

app.post("/getAllRegisteredUsers", authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const offset = (page - 1) * limit;

    const totalUsersQuery = `SELECT COUNT(*) FROM users`;
    const totalUsersResult = await pool.query(totalUsersQuery);
    const totalUsers = parseInt(totalUsersResult.rows[0].count, 10);

    const getUserQuery = `SELECT * FROM users LIMIT $1 OFFSET $2`;
    const users = await pool.query(getUserQuery, [limit, offset]);

    return res
      .status(200)
      .json({ success: true, users: users.rows, page, limit, totalUsers });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

app.post("/blockUnblockUser", authenticate, async (req, res) => {
  try {
    const { userId, blockStatus } = req.body;

    if (!userId || blockStatus === undefined) {
      return res
        .status(400)
        .json({ error: "User ID and block status required" });
    }

    await pool.query("UPDATE users SET isBlocked = $1 WHERE user_id = $2", [
      blockStatus,
      userId,
    ]);

    return res
      .status(200)
      .json({ message: "User status updated successfully" });
  } catch (error) {
    console.error("Error updating user:", error);
    return res.status(500).json({ message: "Internal Server Error" });
  }
});

app.post(
  "/manage-blog",
  authenticate,
  upload.single("featured_image"),
  async (req, res) => {
    try {
      const {
        blog_id,
        blog_title,
        blog_slug,
        blog_description,
        blog_status,
        meta_title,
        meta_description,
        fi_alt_text,
        tags,
        category,
        timestamp,
      } = req.body;

      let featured_image_url = null;

      // If there's a file, upload it to Backblaze B2
      if (req.file) {
        featured_image_url = await uploadToB2(req.file.buffer, blog_slug);
      } else if (blog_id && blog_id !== "null") {
        // Preserve existing image if not re-uploaded
        const { rows } = await pool.query(
          "SELECT featured_image FROM blogs WHERE id = $1",
          [blog_id]
        );
        featured_image_url = rows[0]?.featured_image || null;
      }

      // Prepare the values to be inserted or updated
      const values = {
        blog_title,
        blog_slug,
        blog_description,
        blog_status,
        meta_title,
        meta_description,
        fi_alt_text,
        tags,
        category,
        timestamp,
        featured_image_url,
      };

      // Construct the query based on whether we are inserting or updating
      const { query, values: queryValues } = await constructQuery(
        blog_id,
        values
      );

      // Execute the query
      const result = await pool.query(query, queryValues);

      // Return the blog data after successful operation
      return res
        .status(200)
        .json({ success: true, message: "Operation Success!!" });
    } catch (error) {
      console.error("Error managing blog:", error);
      return res
        .status(500)
        .json({ message: `Internal Server Error: ${error.message}` });
    }
  }
);

app.delete("/deleteBlogs", authenticate, async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: "Invalid or empty 'ids' array." });
    }

    const placeholders = ids.map((_, i) => `$${i + 1}`).join(",");
    const checkQuery = `SELECT id, slug FROM blogs WHERE id IN (${placeholders})`;
    const checkResult = await pool.query(checkQuery, ids);

    const existingBlogs = checkResult.rows;
    const existingIds = existingBlogs.map((row) => row.id);
    const slugsToDelete = existingBlogs.map((row) => row.slug);
    const missingIds = ids.filter((id) => !existingIds.includes(id));

    if (existingIds.length === 0) {
      return res
        .status(404)
        .json({ message: "No matching blogs found to delete.", missingIds });
    }

    // Step 2: Delete from B2
    await Promise.all(slugsToDelete.map(deleteFileFromB2));

    // Step 3: Delete from DB
    const deleteQuery = `DELETE FROM blogs WHERE id IN (${placeholders})`;
    const deleteResult = await pool.query(deleteQuery, existingIds);

    return res.status(200).json({
      message: `${deleteResult.rowCount} blog(s) deleted successfully.`,
      deletedIds: existingIds,
      missingIds: missingIds.length > 0 ? missingIds : undefined,
    });
  } catch (error) {
    console.error("Internal Server Error", error);
    return res.status(500).send(`Internal Server Error: ${error.message}`);
  }
});

module.exports = app;
