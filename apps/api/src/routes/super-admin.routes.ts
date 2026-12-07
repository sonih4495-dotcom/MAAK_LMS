/** /api/super-admin: platform-level B2B institute management, module flags, and course provisioning. */
import { Router } from "express";
import * as ctrl from "../controllers/super-admin.controller";
import { authenticate } from "../middleware/auth";

export const router = Router();

router.get("/tenants", authenticate, ctrl.listTenants);
router.post("/tenants", authenticate, ctrl.createTenant);
router.patch("/tenants/:id", authenticate, ctrl.updateTenant);
router.get("/tenants/:id/courses", authenticate, ctrl.listTenantCourses);
router.put("/tenants/:id/courses", authenticate, ctrl.setTenantCourses);
