import { PageLoading } from '@ant-design/pro-layout';
import { history } from 'umi';
import { API_BASE_URL } from './utils/apiConfig';

const isDev = process.env.NODE_ENV === 'development';
/** 获取用户信息比较慢的时候会展示一个 loading */

export const initialStateConfig = {
  loading: <PageLoading />,
};

/**
 * @see  https://umijs.org/zh-CN/plugins/plugin-initial-state
 * */

// 初始化股票代码映射表
const initCodeMap = () => {
  if (!sessionStorage.getItem("codeMap")) {
    fetch(`${API_BASE_URL}stockInfo`)
      .then(res => res.json())
      .then(data => {
        const codeMap = {};
        data.data.forEach(d => {
          codeMap[d['code']] = d;
        });
        sessionStorage.setItem("codeMap", JSON.stringify(codeMap));
        console.log('Stock codeMap initialized:', Object.keys(codeMap).length, 'stocks');
      })
      .catch(err => {
        console.error('Failed to load stock info:', err);
      });
  }
};

// 应用启动时初始化
initCodeMap();

export async function getInitialState() {
  return {
    settings: {},
  };
}

// ProLayout 支持的api https://procomponents.ant.design/components/layout
export const layout = ({ initialState }) => {
  return {
    rightContentRender: () => null,
    disableContentMargin: false,
    onPageChange: () => {
      // 无需登录检查
    },
    menuHeaderRender: undefined,
    ...initialState?.settings,
  };
};
