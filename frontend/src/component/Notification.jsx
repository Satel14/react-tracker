import { notification } from "antd"

let opened = 0

// Stays `duration` seconds, a few by default. Returns what closes it earlier.
const openNotification = (type, title, description = "", { duration } = {}) => {
  const key = `notice-${opened += 1}`
  notification[type]({
    key,
    message: title,
    className: "pubg-notification",
    description,
    duration,
    placement: "bottomRight"
  })
  return () => notification.destroy(key)
}

export default openNotification
