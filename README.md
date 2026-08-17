# Olympic AI Chatbot

Web chatbot đa phiên dùng **assistant-ui + Next.js**, MongoDB và một trong hai model:

- Gemini API: `gemini-2.5-flash`
- Groq Cloud API: `qwen/qwen3.6-27b`

## Chạy bằng Docker

1. Tạo file `.env` từ `.env.example`.
2. Chọn provider và điền API key tương ứng.
3. Build và chạy:

```bash
docker compose up --build
```

Mở [http://localhost:3000](http://localhost:3000). Dữ liệu MongoDB được giữ trong volume `mongodb_data` sau khi container khởi động lại.

Ví dụ dùng Gemini:

```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_key
```

Ví dụ dùng Groq:

```env
LLM_PROVIDER=groq
GROQ_API_KEY=your_key
```

## Chạy khi phát triển

Khởi động MongoDB (có thể chỉ chạy service Mongo trong Compose), sau đó:

```bash
npm install
npm run dev
```

## Cách hoạt động

- Mỗi phiên có ngân sách tối đa 2.000 token cho nội dung người dùng và phản hồi model.
- Token câu hỏi được ước lượng bảo thủ trước khi gọi model; token đầu ra dùng số liệu do provider trả về.
- Server đặt chỗ ngân sách bằng cập nhật nguyên tử trong MongoDB và truyền phần còn lại vào `maxOutputTokens`.
- Mỗi phiên chỉ gửi chính lịch sử của phiên đó cho model. Tạo phiên mới luôn bắt đầu với mảng tin nhắn trống.
- Lịch sử được tách theo mã ẩn danh lưu trong trình duyệt. Đây không phải cơ chế đăng nhập; nếu cần dùng đa thiết bị hoặc dữ liệu nhạy cảm, hãy bổ sung authentication.
- Câu trả lời render Markdown/GFM, code block có nút sao chép, và toàn bộ phiên có thể tải xuống dưới dạng `.md`.

API key chỉ được đọc trong Route Handler phía server và không được đóng gói vào JavaScript của trình duyệt.
