const express = require("express");
const cors = require("cors");
const pool = require("./config/dbConnect");
const app = express();
const PORT = process.env.PORT || 4000;
const path = require("path");

// Routes
const user = require("./routes/user");
const admin = require("./routes/admin");
const component = require("./routes/component");
const blog = require("./routes/blog");

app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use(express.json());
app.use(
  cors({
    origin: [
      "http://localhost:3000",
      "https://www.codeharem.com",
      "https://codeharem.com",
    ],
    methods: ["GET", "POST", "PUT", "DELETE"], // Can be an array or a string
    credentials: true,
  }),
);

app.use("/api", user);
app.use("/api", admin);
app.use("/api", component);
app.use("/api", blog);

app.get("/", (req, res) => {
  res.json({ status: true, message: "Connected" });
});

app.listen(PORT, () => console.log(`BACKEND RUNNING ON ${PORT}`));
