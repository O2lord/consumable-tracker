import { AuthCard } from "../AuthCard";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="Forgot password" subtitle="Enter your Staff ID and we will email you a link to choose a new password.">
      <ForgotPasswordForm />
    </AuthCard>
  );
}
