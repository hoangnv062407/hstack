# Gọi Benny từ ticket Help Scout

> Bản tiếng Anh: [English](../../guide/08-calling-benny-from-tickets.md)

Tài liệu này dành cho nhân viên hỗ trợ gửi yêu cầu cho Benny bằng Internal Note. Dùng [hướng dẫn vận hành watcher](07-tiep-nhan-helpscout.md) để cài đặt, cấp quyền hoặc xử lý lỗi hệ thống.

## Gửi yêu cầu đầu tiên

1. Mở ticket trong hộp thư đang được HStack theo dõi.
2. Chọn **Note** trên Help Scout để soạn ghi chú nội bộ.
3. Đặt `[hstack]` ở đầu note. Nếu biết app, đặt `[app-id]` ngay sau đó. Dùng ID trong bảng bên dưới.
4. Viết việc cần làm, kết quả mong đợi và giới hạn thao tác. Thêm trang, sản phẩm, bước tái hiện hoặc bằng chứng có sẵn nếu chúng chưa rõ trong ticket.
5. Bấm **Add Note**. Watcher sẽ tạo một note nội bộ riêng để xác nhận và cập nhật tiến độ. Mở ticket để đọc bản cập nhật mới nhất.

Tài khoản viết note phải có **Help Scout User ID** trong `HSTACK_HELPSCOUT_OPERATOR_IDS`. Danh sách này do người vận hành quản lý. Chỉ gửi yêu cầu khi watcher đang chạy và ticket nằm trong hộp thư đã cấu hình. Watcher cũng áp dụng mốc thời gian bắt đầu quét và bộ lọc số ticket nếu người vận hành đã bật bộ lọc đó.

## Tham chiếu cú pháp

| Thành phần | Bắt buộc | Cách dùng |
| --- | --- | --- |
| `[hstack]` | Có | Đặt ở đầu Internal Note. Cú pháp này chấp nhận chữ hoa hoặc chữ thường. |
| `[app-id]` | Khuyến nghị khi biết app | Đặt ngay sau `[hstack]`, dùng ID chữ thường trong bảng định tuyến. Watcher dùng ID này để xếp lịch trước khi runner bắt đầu. |
| `[verify]` | Chế độ tùy chọn | Chỉ xác minh lại PR đã merge hoặc bản sửa đã lên production/live (bỏ qua hàng đợi, không tạo worktree, không sửa code hay để lại thay đổi CS Dashboard vĩnh viễn). |
| Nội dung yêu cầu | Có để Benny biết việc cần làm | Nêu mục tiêu, thao tác cần tái hiện, hành vi thực tế, hành vi mong đợi và phạm vi được phép thay đổi. Benny đọc thêm lịch sử ticket. |
| `[silent]` | Tùy chọn | Tắt @mention khi hoàn thành lượt này. Với `[hstack]`, đặt sau app ID. Với `[continue]` hoặc `[resume]`, đặt sau lệnh. |
| `[status]` | Lệnh riêng | Đăng một Internal Note chỉ chứa lệnh này để xem trạng thái và công đoạn gần nhất. |
| `[usage]` | Lệnh riêng | Đăng một Internal Note chỉ chứa lệnh này để xem thời gian và token của từng lượt runner trên ticket. |
| `[stop]` | Lệnh riêng | Dừng các lượt đang chạy hoặc xếp hàng của chính ticket này. |
| `[pause]` | Lệnh riêng | Tạm dừng lượt đang chạy hoặc xếp hàng trên ticket này và giữ nguyên session + worktree để chạy tiếp bằng `[resume]`. |
| `[continue]` | Lệnh riêng | Tạo lượt runner mới để tiếp tục công việc từ lượt gần nhất chưa hoàn thành trên chính ticket này. |
| `[resume]` | Lệnh riêng | Chạy tiếp đúng session và worktree của lượt đang tạm dừng gần nhất trên ticket này. |

```text
[hstack] [cart-drawer] Kiểm tra lỗi thêm hàng vào giỏ. Tái hiện theo video trong ticket, sửa và xác minh lại cùng luồng. Chỉ dùng Internal Note.
```

Gõ `[hstack]` trong reply gửi khách, trong tin nhắn của khách hoặc ở giữa note sẽ không kích hoạt watcher. Một Internal Note mới có `[hstack]` hợp lệ là một yêu cầu mới. Watcher ghi nhận theo cặp ID cuộc hội thoại và ID note, nên quét lại cùng một note không tạo thêm lượt chạy.

### App ID

Đây là 10 ID có trong bảng định tuyến của watcher hiện tại. Dùng giá trị ở cột **Cú pháp** để yêu cầu chạy theo project.

| App | App ID | Cú pháp | Tag Help Scout | Tệp config Benny |
| --- | --- | --- | --- | --- |
| Snapcart / Cart Drawer | `cart-drawer` | `[hstack] [cart-drawer]` | `snapcart` | `cart-drawer.json` |
| Add to Cart | `add-to-cart` | `[hstack] [add-to-cart]` | `atc` | `add-to-cart.json` |
| BOGO+ | `bogo-plus` | `[hstack] [bogo-plus]` | `bogo` | `bogo-plus.json` |
| Snap Buy Block / Buy Box App | `buy-box-app` | `[hstack] [buy-box-app]` | `snapbuyblock`, `snapbuybox` | `buy-box-app.json` |
| Snap B2B | `snap-b2b` | `[hstack] [snap-b2b]` | `snapb2b` | `snap-b2b.json` |
| Snap COD | `snap-cod` | `[hstack] [snap-cod]` | `snapcod` | `snap-cod.json` |
| Snap Coupon | `snap-coupon` | `[hstack] [snap-coupon]` | `snapcoupon` | `snap-coupon.json` |
| Snapprice | `snap-price` | `[hstack] [snap-price]` | `snapprice` | `snap-price.json` |
| Wi2B B2B Wholesale Pricing | `wi2b` | `[hstack] [wi2b]` | Chưa tìm thấy tag riêng | `wi2b.json` |
| SnapNoti / Wizz Notification X | `wizz-notification-x` | `[hstack] [wizz-notification-x]` | `snapnoti` | `wizz-notification-x.json` |

Các tag trong bảng đã được tìm thấy trên Help Scout. Wi2B có app ID riêng dù chưa tìm thấy tag riêng. Nếu ticket về Wi2B, dùng `[wi2b]`. Watcher hiện đọc **app ID trong note** để chọn project. Ví dụ, ticket có tag `snapcart` vẫn cần `[cart-drawer]` trong note để vào hàng đợi Snapcart. Với cài đặt khác, lấy ID từ tệp JSON do `HSTACK_BENNY_APP_ROUTES` chỉ định.

Nếu chưa biết app, dùng `[hstack]` và cung cấp dấu hiệu nhận diện như tính năng, trang hoặc tên widget. Note thiếu app ID hợp lệ chạy theo luồng riêng để Benny phân loại. Nếu app chỉ định mâu thuẫn với ticket, Benny dừng phần thao tác phụ thuộc app ở bước phân loại.

## Hàng đợi và trạng thái

Watcher thường quét cách nhau khoảng **20 giây**, cộng thời gian xử lý lượt quét. Việc xác nhận tiếp nhận và việc khởi chạy runner là hai mốc riêng.

- **Cùng project hoặc cùng ticket** chạy lần lượt theo thứ tự watcher tiếp nhận. Hai app ID trỏ về cùng tệp cấu hình Benny dùng chung hàng đợi.
- **Khác project** có thể chạy đồng thời. Ví dụ, một lượt có `[cart-drawer]` và một lượt có `[bogo-plus]` có thể chạy song song nếu cả hai đã được định tuyến và không phải chờ một lượt chạy riêng đứng trước.
- **Chưa xác định project** thì lượt đó chạy riêng. Một lượt chỉ có `[hstack]` có thể phải đợi các lượt trước và cũng có thể giữ các lượt phía sau.

| Trạng thái | Ý nghĩa |
| --- | --- |
| **Đã tiếp nhận yêu cầu** | Watcher đã ghi nhận note. Claude có thể vẫn đang chờ đến lượt. |
| **Đang xếp hàng** | Note hiển thị vị trí và ticket đang chạy mà lượt này phải chờ. Vị trí 1 là lượt kế tiếp trong nhóm đang chờ. Vị trí và mã ticket được cập nhật khi hàng đợi tiến lên. |
| **Đang xử lý** | Claude đã bắt đầu. Benny cập nhật cùng note khi chuyển công đoạn hoặc khi thay đổi việc đang làm. |
| **Bị chặn** | Benny cần điều kiện cụ thể để tiếp tục, ví dụ đúng link preview, quyền truy cập hoặc bằng chứng còn thiếu. |
| **Gặp lỗi** | Lượt xử lý gặp lỗi hoặc runner đã thoát mà chưa ghi kết quả cuối. |
| **Đã dừng** | Operator đã yêu cầu dừng. Runner đã thoát hoặc lượt bị dừng khi còn trong hàng đợi. |
| **Đang tạm dừng** | Operator đã tạm dừng bằng `[pause]`. Session runner và worktree (kèm các thay đổi cục bộ) được giữ nguyên để chạy tiếp bằng `[resume]`. |
| **Đã hoàn thành** | Benny đã ghi kết quả theo phạm vi yêu cầu. Đọc mục **Xác minh** để biết kết quả quan sát được trên bản nháp, staging hay storefront đang xuất bản. |

Ví dụ, nếu #71563 đang xử lý và có hai lượt cùng hàng đợi phía sau, lượt sau cùng có thể hiện **“Đang xếp hàng. Thứ 2 trong hàng đợi. Đang chờ ticket #71563 xử lý xong.”** Khi lượt kế tiếp bắt đầu, note đổi thành **Thứ 1** và hiển thị ticket đang chạy mới.

Note kết quả có thể có các mục **Vấn đề**, **Nguyên nhân**, **Thay đổi**, **Xác minh**, **Còn lại** và **Liên kết**. Kiểm tra mục **Còn lại** để biết chính xác thứ cần bổ sung. Các liên kết có nhãn như **Preview bản nháp**, **Video trước sửa**, **Video sau sửa** hoặc **Pull request**.

Benny ghi rõ công đoạn và việc đang làm, ví dụ **“Đang xử lý. Tái hiện · Đang thử thêm bốn sách vào giỏ trên trang Hyperion.”** Khi chuyển sang sửa, cùng note có thể đổi thành **“Đang xử lý. Sửa mã nguồn · Đang sửa luồng tự thêm quà theo nhiều mức trong GoalOrder.js.”** Các công đoạn tùy theo công việc gồm phân loại, tái hiện, điều tra nguyên nhân, sửa mã nguồn hoặc cấu hình, xác minh và bàn giao.

## Nhận ping khi xong

Benny mặc định lưu kết quả rồi dùng Help Scout Inbox API để ping người gửi yêu cầu khi lượt đạt **Đã hoàn thành**. Benny lấy `mention` handle của tài khoản và dùng `@handle` trong ghi chú nội bộ. Với `[continue]` hoặc `[resume]`, người nhận là người viết note tiếp tục. Các lượt **Bị chặn**, **Gặp lỗi**, **Đã dừng** hoặc **Đang tạm dừng** cập nhật note trạng thái. Nếu tra cứu handle hoặc gửi mention gặp lỗi, xem lý do trong note kết quả.

Để tắt ping cho một lượt, dùng `[silent]`. Ví dụ:

```text
[hstack] [cart-drawer] [silent] Chỉ xác minh bản sửa và ghi kết quả vào Internal Note.
```

```text
[continue] [silent]
```

```text
[resume] [silent]
```

## Tra trạng thái và mức sử dụng

Đăng một Internal Note mới chỉ chứa một trong hai lệnh dưới đây. Watcher trả lời bằng Internal Note khi quét ticket. Hai lệnh dùng cùng quyền operator như `[hstack]` và chạy trong watcher, nên không khởi chạy Claude hoặc phải chờ một lượt xử lý kết thúc.

```text
[status]
```

`[status]` ưu tiên lượt đang chạy và các lượt xếp hàng. Với lượt đang chạy, nó hiển thị công đoạn đã ghi, việc Benny đang làm và thao tác Claude gần nhất có thể đọc được từ nhật ký, chẳng hạn **Thao tác gần nhất: Chạy build để kiểm tra bản sửa**. Khi ticket không còn lượt chạy hoặc chờ, lệnh trả về lượt gần nhất.

```text
[usage]
```

`[usage]` thống kê từng lượt Claude trên ticket và cộng số liệu ở hàng **Tổng**.

| Lượt Benny | Trạng thái | Thời gian Claude | Input | Ghi cache | Đọc cache | Output | Tổng token |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Lượt 1 | Đã hoàn thành | 4 phút 10 giây | 1.000 | 500 | 2.000 | 300 | 3.800 |
| Lượt 2 | Đang xử lý | 2 phút 30 giây | 600 | 200 | 1.000 | 200 | 2.000 |
| **Tổng** | | **6 phút 40 giây** | **1.600** | **700** | **3.000** | **500** | **5.800** |

Đây là số liệu minh họa. Thời gian đo từ lúc runner bắt đầu, gồm cả lúc Claude chờ công cụ. Thời gian xếp hàng không được cộng. Tổng token là tổng bốn cột token, gồm số liệu tác vụ con có trong log Claude. Lượt đang chạy có số tạm tính. Dấu **—** là thiếu dữ liệu, và hàng **Tổng** chỉ cộng phần đã ghi nhận.

## Dừng, tạm dừng và tiếp tục xử lý

Đăng một Internal Note riêng trong ticket cần điều khiển. Các lệnh dùng cùng quyền operator như `[hstack]`.

```text
[stop]
```

Watcher yêu cầu dừng các lượt đã nhận trước lệnh trên đúng ticket đó, gồm lượt đang chạy và lượt còn chờ. Note lệnh xác nhận đã gửi yêu cầu dừng. Note của lượt bị dừng đổi thành **Đã dừng** khi runner đã thoát hoặc khi lượt chờ đã bị hủy. Sau đó, watcher tiếp tục các ticket đang chờ. Các thay đổi đã lưu trước khi dừng vẫn tồn tại.

```text
[pause]
```

Watcher tạm dừng các lượt đang chạy hoặc đang chờ trên ticket đó nhưng **không** dọn worktree và sẽ lưu lại `sessionId` của runner trong receipt. Note của lượt chuyển sang **Đang tạm dừng**. Các thay đổi cục bộ chưa commit trong worktree được giữ nguyên để chạy tiếp.

```text
[continue]
```

Watcher tạo một lượt **mới** từ lượt gần nhất chưa hoàn thành của ticket, chẳng hạn lượt **Bị chặn**, **Gặp lỗi** hoặc **Đã dừng**. Benny nhận yêu cầu gốc, app ID trong yêu cầu, lịch sử ticket và note tiến độ cũ để kiểm tra phần đã làm và tiếp tục phần còn lại. Lượt mới có note và số liệu sử dụng riêng. Nếu lượt gần nhất đã hoàn thành hoặc ticket đang có một lượt còn hiệu lực, watcher sẽ báo lý do và không tạo lượt mới.

```text
[resume]
```

Watcher tìm lượt **Đang tạm dừng** gần nhất của ticket và khởi chạy lại đúng session cũ (`--resume <sessionId>`) trên cùng worktree đó dưới một request key mới — agent tiếp tục ngay tại bước đang làm dở cùng các thay đổi chưa commit trong worktree, không phải làm lại từ đầu như `[continue]`.

Ví dụ, khi một lượt bị chặn vì thiếu theme preview, hãy bổ sung link trong Internal Note thường rồi đăng một note riêng chứa `[continue]`. Khi muốn tạm nghỉ giữa chừng rồi làm tiếp đúng phiên đang chạy, dùng `[pause]` và sau đó gửi `[resume]`.

## Thư viện ví dụ

### Tái hiện và thu bằng chứng

```text
[hstack] [snap-price] Chỉ tái hiện lỗi và thu bằng chứng. Trên trang sản phẩm trong ticket, kiểm tra nhãn Elf Approved ở góc trên bên trái trên desktop và mobile. Khách báo nhãn xuất hiện hai lần. Ghi rõ theme đã kiểm tra, kết quả trên từng thiết bị và đính kèm video nếu có. Không sửa hoặc publish.
```

### Điều tra, sửa và xác minh

```text
[hstack] [cart-drawer] Điều tra lỗi bấm Add to cart mà drawer không mở. Dùng đúng sản phẩm và bước trong ticket. Nếu tái hiện được, sửa trong phạm vi cần thiết và kiểm tra lại nút chính lẫn nút sticky. Ghi nguyên nhân, môi trường xác minh và link bằng chứng. Chỉ dùng Internal Note.
```

### Chuẩn bị bản nháp để người khác duyệt

```text
[hstack] [bogo-plus] Điều tra vì sao Mix & Match hiện trong theme editor nhưng mất trên trang sản phẩm. Nếu cần sửa theme, dùng bản nháp để thử. Không publish. Gửi link preview, kết quả trước và sau, và lưu ý nếu preview cần quyền quản trị.
```

### Xác minh bản sửa đã có

```text
[hstack] [snap-cod] Chỉ xác minh bản sửa đã chuẩn bị trong ticket. Chạy lại đúng bước khách báo trên môi trường được nêu trong ticket. Ghi rõ bước nào đạt, bước nào còn lỗi và bằng chứng. Không thực hiện thay đổi thêm.
```

### Chưa biết app

```text
[hstack] Xác định app liên quan trước. Khách thấy popup khi thêm biến thể vào giỏ, nhưng ticket chưa rõ popup thuộc app nào. Dùng video và link sản phẩm trong ticket để phân loại. Nếu còn nhiều khả năng, ghi cụ thể thông tin cần bổ sung.
```

### Tiếp tục sau khi có quyền hoặc link preview

```text
[hstack] [snap-price] Tiếp tục lượt trước. Khách đã cung cấp link preview đúng theme trong Internal Note ngay phía trên. Dùng kết quả đã có, kiểm tra lại lỗi trên đúng sản phẩm và ghi kết quả.
```

### Thử ping mà không chạy điều tra

```text
[hstack] TEST completion mention only. Mark this test done and ping the author. Do not investigate or change the storefront or repository. Use internal notes only.
```

Chỉ dùng ví dụ thử ping trên ticket được phép dùng để test. Lượt thử vẫn là một yêu cầu thật trong hàng đợi.

## Khi kết quả khác mong đợi

| Tình huống | Cách kiểm tra |
| --- | --- |
| Chưa thấy note tiếp nhận | Kiểm tra đây là Internal Note, `[hstack]` nằm ở đầu, bạn có trong danh sách operator và ticket thuộc inbox watcher theo dõi. Nếu vẫn không có sau một lượt quét, gửi số ticket và thời điểm đăng note cho người vận hành. |
| Đã tiếp nhận nhưng chờ lâu | Xem trạng thái hàng đợi. Nếu note chỉ hiện **Đã tiếp nhận**, người vận hành có thể đối chiếu mã yêu cầu với tiến trình Claude và log. Kiểm tra app ID nếu bạn kỳ vọng hai project chạy song song. |
| Benny cần thêm dữ liệu | Cung cấp đúng trang, sản phẩm, bước tái hiện, theme preview hoặc quyền được nêu trong mục **Còn lại**. Khi lượt cũ đã kết thúc và bạn muốn chạy lại, viết Internal Note mới với `[hstack]` và tham chiếu kết quả cũ. |
| Muốn dừng một lượt đang chạy | Đăng `[stop]` trên chính ticket và xem note xác nhận. Đợi trạng thái **Đã dừng** trước khi kiểm tra phần việc đã lưu. |
| Muốn tiếp tục lượt bị gián đoạn | Bổ sung thông tin còn thiếu nếu có, rồi đăng `[continue]` trên chính ticket. |
| Lượt đã hoàn thành nhưng không thấy ping | Kiểm tra note kích hoạt có `[silent]` không, rồi kiểm tra note @mention và thông báo Help Scout. Nếu note kết quả báo lỗi nhận diện hoặc gửi mention, cung cấp mã yêu cầu cho người vận hành. |

Khi một lượt đang chờ hoặc đang chạy, tránh đăng lại cùng một lệnh. Nếu cần bổ sung bối cảnh cho người đang xem ticket, dùng Internal Note không mở đầu bằng `[hstack]`. Khi muốn mở một lượt mới, ghi rõ điều gì đã thay đổi so với lượt trước.
