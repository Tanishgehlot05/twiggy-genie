import { body, signedIn } from "@/lib/http";
import { profileSchema } from "@/lib/profile-schema";
import { updateProfile } from "@/lib/services/users";

export const GET = signedIn(async (user) => user);
export const PUT = signedIn(async (user, req) => updateProfile(user, await body(req, profileSchema)));
