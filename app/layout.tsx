import "./globals.css";
import "./glass.css";
import "./graded-video.css";
export const metadata = {
  title: "数字人口播工作台",
  description: "上传口播图和音频，制作数字人口播视频。",
  icons: { icon: "/favicon.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
