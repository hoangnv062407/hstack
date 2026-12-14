# Dùng hstack-mode

> Bản tiếng Anh: [English](../../guide/02-hstack-mode.md)

`hstack-mode` đọc mục tiêu, chọn playbook và gọi các skill cần thiết theo từng bước. Dùng [bảng cú pháp theo harness](01-cai-dat.md#3-cú-pháp-gọi-skill-theo-harness) trong trang cài đặt và thay `hstack-help` bằng `hstack-mode`.

Một yêu cầu tốt nêu hành vi đang sai hoặc cần bổ sung, điều kiện hoàn thành có thể kiểm tra và giới hạn thao tác. Ví dụ, trong Codex:

```text
$hstack-mode Kiểm tra vì sao bộ lọc mất lựa chọn sau khi tải lại trang.
Tái hiện bằng dữ liệu test, rồi sửa trong worktree riêng.
Hoàn thành khi bộ lọc giữ đúng lựa chọn sau reload và luồng xóa bộ lọc vẫn hoạt động.
```

| Công việc | Playbook thường dùng |
| --- | --- |
| Giải thích hành vi hoặc tìm nguyên nhân | Investigation |
| Tái hiện và sửa lỗi có triệu chứng cụ thể | Bug fix |
| Thêm hành vi mới | [Feature](#phát-triển-chức-năng-mới) |
| Đổi cấu trúc, giữ hành vi hiện tại | Refactoring |
| Chẩn đoán chậm với phép đo cụ thể | Perf issue |
| Ước lượng hoặc chia một thay đổi thành nhiều giai đoạn | Multi-phase plan |

Xem [router và danh sách playbook](../../../core/skills/hoang-mode/SKILL.md) để biết điều kiện chọn từng nhánh. Khi chuyển chủ đề trong cùng phiên, nói rõ đây là việc mới và nêu mục tiêu mới để router chọn lại playbook.

Chọn skill trực tiếp khi bạn đã biết mình cần thao tác nào. `hstack-architect` phác thảo cấu trúc dữ liệu và ranh giới module. `hstack-tdd` dẫn dắt thay đổi bằng kiểm thử hành vi. `hstack-deslop` rà phần diff trước khi commit. Các nguyên tắc trong router giúp agent quyết định bước nào cần prototype, đo đạc hoặc đối chiếu độc lập.

## Phát triển chức năng mới

Dùng playbook Feature khi yêu cầu thêm hành vi chưa có. Playbook coi thiết kế là rủi ro chính: lần theo subsystem, chốt shape với `architect`, chia việc thành các đơn vị kiểm chứng được, giao implementation, rồi kiểm chứng trên bề mặt người dùng thật sự dùng.

Viết yêu cầu gồm:

- **Hành vi mới** và ai dùng nó.
- **Điều kiện chấp nhận** có thể pass/fail, không chỉ là mô tả.
- **Phần phải giữ nguyên byte-for-byte** trong các luồng hiện có.
- **Phạm vi được phép**: file, app, môi trường.

Ví dụ (cú pháp Codex; harness khác dùng [tiền tố tương ứng](01-cai-dat.md#3-cú-pháp-gọi-skill-theo-harness)):

```text
$hstack-mode Thêm gợi ý ngày giao hàng theo từng shop vào cart drawer.
Đọc luồng render cart hiện tại trước. Giữ nguyên totals và logic gift hiện có.
Hoàn thành khi gợi ý hiện ngày giao gần nhất theo timezone của shop, luồng cart rỗng vẫn render, và drawer mobile giữ layout hiện tại.
```

Các bước tiếp theo:

1. `hstack-mode` lần theo subsystem bị ảnh hưởng và chạy skill `architect` cho data shape và ranh giới module.
2. Nó viết throughput checkpoint: các bước blocking trước, workstream độc lập, shared state, và cách chia nhỏ an toàn nhất.
3. Nó giao implementation cho subagent dùng model feature với scope cụ thể, hoặc dùng `arena` khi có nhiều thiết kế khả thi.
4. Nó kiểm chứng trên bề mặt thật: UI qua Chrome DevTools MCP, CLI qua runtime, backend qua API hoặc event log.
5. Nó rebase thành các commit nhỏ, có thứ tự và chạy playbook mở PR.

Kiểm chứng là một phần của feature, không phải bước phụ. Dùng `hstack-create-verification-skill` khi app cần một hành trình kiểm chứng tái sử dụng, và đọc [03 · Kiểm chứng và draft PR](03-kiem-chung.md) để biết mức bằng chứng. Nếu thiết kế còn tranh cãi, yêu cầu `hstack-mode` chạy `interrogate` trước khi ship.

Với ticket Help Scout, bắt đầu từ [Benny](04-benny.md) để luồng chạy dùng đúng tab, đúng staging và đúng quyền xuất bản.
